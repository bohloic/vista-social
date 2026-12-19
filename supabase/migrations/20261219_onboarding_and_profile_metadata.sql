-- Buffer/Metricool-style registration & onboarding metadata on user_profiles
-- Idempotent migration: safe to re-run

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS first_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS acquisition_source TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS business_type TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS primary_goal TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;

-- Super-admin accounts bypass the onboarding modal
UPDATE public.user_profiles
SET
  onboarding_completed = TRUE,
  onboarding_completed_at = COALESCE(onboarding_completed_at, NOW())
WHERE role = 'super_admin'
  AND onboarding_completed = FALSE;

CREATE INDEX IF NOT EXISTS idx_user_profiles_acquisition_source
  ON public.user_profiles (acquisition_source)
  WHERE acquisition_source <> '';
