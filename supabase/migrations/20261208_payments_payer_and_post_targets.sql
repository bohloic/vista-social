-- Ensure mobile_money_transactions stores payer user_id and rich payer metadata
ALTER TABLE public.mobile_money_transactions
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_transactions_user_id
  ON public.mobile_money_transactions(user_id);

-- Ensure posts.channel_customizations exists for multi-network target persistence
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS channel_customizations JSONB DEFAULT '{}'::jsonb;
