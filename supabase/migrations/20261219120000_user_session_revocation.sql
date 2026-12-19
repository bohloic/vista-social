ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS session_revoked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_user_profiles_session_revoked_at
  ON public.user_profiles (session_revoked_at)
  WHERE session_revoked_at IS NOT NULL;
