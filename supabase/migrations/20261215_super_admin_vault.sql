-- ==============================================================================
-- MIGRATION: 20261215_super_admin_vault.sql
-- PURPOSE  : Isolated Zero-Trust Super-Admin Vault (Passkey WebAuthn, TOTP,
--            Master Passphrase, Revocable Sessions, Trusted Devices,
--            Anti-Replay Challenges) + Workspace Suspension controls.
-- ==============================================================================

-- 1. WORKSPACES: Suspension & Freeze Controls
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_workspaces_is_suspended
  ON public.workspaces(is_suspended);

-- 2. SUPER-ADMIN VAULT CONFIG (Singleton, 100% service_role only - zero client RLS policies)
CREATE TABLE IF NOT EXISTS public.super_admin_vault_config (
  singleton_key TEXT PRIMARY KEY DEFAULT 'primary' CHECK (singleton_key = 'primary'),
  owner_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  owner_email TEXT NOT NULL,
  passphrase_hash TEXT NOT NULL,
  passphrase_salt TEXT NOT NULL,
  totp_secret_encrypted TEXT NOT NULL,
  totp_verified BOOLEAN NOT NULL DEFAULT FALSE,
  totp_last_used_step BIGINT NOT NULL DEFAULT 0,
  recovery_codes_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
  require_both_mfa BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  last_login_ip TEXT DEFAULT '',
  is_initialized BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.super_admin_vault_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_vault_config FORCE ROW LEVEL SECURITY;

-- 3. SUPER-ADMIN WEBAUTHN PASSKEYS (Hardware/Biometric credentials)
CREATE TABLE IF NOT EXISTS public.super_admin_webauthn_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id TEXT UNIQUE NOT NULL,
  friendly_name TEXT NOT NULL DEFAULT 'Passkey',
  public_key_jwk JSONB NOT NULL,
  algorithm INT NOT NULL DEFAULT -7,
  counter BIGINT NOT NULL DEFAULT 0,
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_type TEXT DEFAULT 'platform',
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.super_admin_webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_webauthn_credentials FORCE ROW LEVEL SECURITY;

-- 4. SUPER-ADMIN REVOCABLE SESSIONS
CREATE TABLE IF NOT EXISTS public.super_admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT UNIQUE NOT NULL,
  owner_email TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  ip_subnet_hash TEXT NOT NULL DEFAULT '',
  ua_hash TEXT NOT NULL DEFAULT '',
  device_fingerprint_hash TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT 'Appareil',
  geo_summary TEXT NOT NULL DEFAULT '',
  mfa_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_step_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sa_sessions_token_hash
  ON public.super_admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sa_sessions_active
  ON public.super_admin_sessions(revoked_at, expires_at DESC);

ALTER TABLE public.super_admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_sessions FORCE ROW LEVEL SECURITY;

-- 5. SUPER-ADMIN TRUSTED DEVICES
CREATE TABLE IF NOT EXISTS public.super_admin_trusted_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_fingerprint_hash TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL DEFAULT 'Appareil autorisé',
  os_name TEXT DEFAULT '',
  browser_name TEXT DEFAULT '',
  last_ip TEXT DEFAULT '',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.super_admin_trusted_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_trusted_devices FORCE ROW LEVEL SECURITY;

-- 6. SUPER-ADMIN SINGLE-USE EPHEMERAL CHALLENGES (Anti-Replay)
CREATE TABLE IF NOT EXISTS public.super_admin_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose TEXT NOT NULL CHECK (purpose IN ('webauthn_register', 'webauthn_login', 'webauthn_stepup', 'login_mfa')),
  challenge TEXT UNIQUE NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sa_challenges_expires
  ON public.super_admin_challenges(expires_at);

ALTER TABLE public.super_admin_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_challenges FORCE ROW LEVEL SECURITY;
