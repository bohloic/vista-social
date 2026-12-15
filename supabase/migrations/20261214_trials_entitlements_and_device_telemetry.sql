-- ==============================================================================
-- MIGRATION: 20261214_trials_entitlements_and_device_telemetry.sql
-- PURPOSE  : 7-day Reverse Trial lifecycle, workspace ownership, strict subscription
--            expiration audit, AI credit usage tracking, anti-abuse trial ledger,
--            and Super-Admin-only user/device telemetry & audit logs.
-- ==============================================================================

-- 1. WORKSPACES: Ownership & 7-day Trial Metadata
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trial_plan TEXT DEFAULT 'pro',
  ADD COLUMN IF NOT EXISTS trial_status TEXT DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS downgraded_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'workspaces_trial_status_check'
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT workspaces_trial_status_check
      CHECK (trial_status IN ('none', 'active', 'expired', 'converted', 'ineligible'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workspaces_owner_user_id
  ON public.workspaces(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_workspaces_trial_status_ends
  ON public.workspaces(trial_status, trial_ends_at);

-- Backfill owner_user_id for existing workspaces using earliest admin/super_admin or member
UPDATE public.workspaces w
SET owner_user_id = sub.user_id
FROM (
  SELECT DISTINCT ON (wm.workspace_id)
    wm.workspace_id,
    wm.user_id
  FROM public.workspace_members wm
  ORDER BY
    wm.workspace_id,
    CASE wm.role
      WHEN 'super_admin' THEN 1
      WHEN 'admin' THEN 2
      WHEN 'manager' THEN 3
      WHEN 'editor' THEN 4
      ELSE 5
    END,
    wm.created_at ASC
) sub
WHERE w.id = sub.workspace_id
  AND w.owner_user_id IS NULL;

-- 2. ANTI-ABUSE PERSISTENT TRIAL CONSUMPTION LEDGER (Survives account/workspace deletion)
CREATE TABLE IF NOT EXISTS public.trial_consumption_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hash TEXT NOT NULL,
  email_masked TEXT NOT NULL DEFAULT '',
  device_fingerprint_hash TEXT,
  ip_hash TEXT,
  first_user_id UUID,
  first_workspace_id UUID,
  trial_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  trial_ends_at TIMESTAMPTZ NOT NULL,
  revoked_by_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trial_ledger_email_hash
  ON public.trial_consumption_ledger(email_hash);
CREATE INDEX IF NOT EXISTS idx_trial_ledger_device_hash
  ON public.trial_consumption_ledger(device_fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_trial_ledger_ip_hash
  ON public.trial_consumption_ledger(ip_hash);

ALTER TABLE public.trial_consumption_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trial_consumption_ledger FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "trial_ledger_super_admin_only" ON public.trial_consumption_ledger;
CREATE POLICY "trial_ledger_super_admin_only" ON public.trial_consumption_ledger
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 3. USER & MACHINE FORENSIC TELEMETRY (Strictly Super-Admin Only)
CREATE TABLE IF NOT EXISTS public.user_device_telemetry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  user_email TEXT NOT NULL DEFAULT '',
  email_hash TEXT NOT NULL DEFAULT '',
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  device_fingerprint_hash TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  geo_country TEXT DEFAULT '',
  geo_city TEXT DEFAULT '',
  geo_region TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  os_name TEXT DEFAULT '',
  browser_name TEXT DEFAULT '',
  device_type TEXT DEFAULT 'desktop',
  screen_resolution TEXT DEFAULT '',
  timezone TEXT DEFAULT '',
  language TEXT DEFAULT '',
  hardware_concurrency INT,
  device_memory_gb NUMERIC(5, 2),
  risk_score INT NOT NULL DEFAULT 0,
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_telemetry_created
  ON public.user_device_telemetry(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_telemetry_user_id
  ON public.user_device_telemetry(user_id);
CREATE INDEX IF NOT EXISTS idx_device_telemetry_fp_hash
  ON public.user_device_telemetry(device_fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_device_telemetry_email_hash
  ON public.user_device_telemetry(email_hash);

ALTER TABLE public.user_device_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_device_telemetry FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "device_telemetry_super_admin_only" ON public.user_device_telemetry;
CREATE POLICY "device_telemetry_super_admin_only" ON public.user_device_telemetry
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4. SUBSCRIPTION & TRIAL LIFECYCLE AUDIT EVENTS
CREATE TABLE IF NOT EXISTS public.subscription_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  from_plan TEXT,
  to_plan TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_events_workspace
  ON public.subscription_events(workspace_id, created_at DESC);

ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscription_events_select_member" ON public.subscription_events;
CREATE POLICY "subscription_events_select_member" ON public.subscription_events
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id) OR public.is_super_admin());

DROP POLICY IF EXISTS "subscription_events_write_super_admin" ON public.subscription_events;
CREATE POLICY "subscription_events_write_super_admin" ON public.subscription_events
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 5. AI USAGE CREDITS LEDGER
CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  feature TEXT NOT NULL,
  credits INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_ws_created
  ON public.ai_usage_logs(workspace_id, created_at DESC);

ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ai_usage_logs_select_member" ON public.ai_usage_logs;
CREATE POLICY "ai_usage_logs_select_member" ON public.ai_usage_logs
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id) OR public.is_super_admin());

DROP POLICY IF EXISTS "ai_usage_logs_insert_member" ON public.ai_usage_logs;
CREATE POLICY "ai_usage_logs_insert_member" ON public.ai_usage_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_workspace_member(workspace_id) OR public.is_super_admin());

-- 6. IMMUTABLE SUPER-ADMIN AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.super_admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  admin_email TEXT NOT NULL DEFAULT '',
  admin_ip TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_id TEXT DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_super_admin_audit_created
  ON public.super_admin_audit_logs(created_at DESC);

ALTER TABLE public.super_admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "super_admin_audit_only" ON public.super_admin_audit_logs;
CREATE POLICY "super_admin_audit_only" ON public.super_admin_audit_logs
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());
