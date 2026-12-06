-- Extended user profile fields + global site_maintenance support via app_config
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS job_title TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'Côte d''Ivoire',
  ADD COLUMN IF NOT EXISTS timezone TEXT DEFAULT 'Africa/Abidjan',
  ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'fr';

