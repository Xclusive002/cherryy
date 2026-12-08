CREATE TYPE public.payment_transaction_type AS ENUM (
  'coin_topup',
  'subscription',
  'refund'
);
--> statement-breakpoint
CREATE TYPE public.payment_transaction_status AS ENUM (
  'pending',
  'processing',
  'success',
  'failed',
  'refunded'
);
--> statement-breakpoint
CREATE TYPE public.subscription_status AS ENUM (
  'pending',
  'active',
  'past_due',
  'cancel_at_period_end',
  'expired',
  'cancelled',
  'suspended'
);
--> statement-breakpoint
CREATE TYPE public.wallet_transaction_type AS ENUM (
  'topup',
  'store_purchase',
  'admin_credit',
  'admin_debit',
  'reversal',
  'refund_hold'
);
--> statement-breakpoint
CREATE TYPE public.store_purchase_status AS ENUM ('completed', 'reversed');
--> statement-breakpoint
CREATE TYPE public.refund_status AS ENUM (
  'requested',
  'pending',
  'processed',
  'failed',
  'rejected'
);
--> statement-breakpoint

CREATE TABLE public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  name varchar(80) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  monthly_price_kobo integer NOT NULL CHECK (monthly_price_kobo >= 0),
  quarterly_price_kobo integer NOT NULL CHECK (quarterly_price_kobo >= 0),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  paystack_monthly_plan_code text,
  paystack_quarterly_plan_code text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.coin_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  name varchar(80) NOT NULL,
  coins integer NOT NULL CHECK (coins > 0),
  price_kobo integer NOT NULL CHECK (price_kobo > 0),
  popular boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  name varchar(80) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  price_coins integer NOT NULL CHECK (price_coins > 0),
  entitlement_key varchar(80) NOT NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds > 0),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.wallets (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  balance_coins integer NOT NULL DEFAULT 0 CHECK (balance_coins >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.payment_customers (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  paystack_customer_code text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  type public.payment_transaction_type NOT NULL,
  status public.payment_transaction_status NOT NULL DEFAULT 'pending',
  reference varchar(120) NOT NULL UNIQUE,
  idempotency_key varchar(120) UNIQUE,
  amount_kobo integer NOT NULL CHECK (amount_kobo > 0),
  currency varchar(3) NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  coin_package_id uuid REFERENCES public.coin_packages(id) ON DELETE SET NULL,
  subscription_plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  billing_interval varchar(10) CHECK (billing_interval IN ('monthly', 'quarterly')),
  paystack_customer_code text,
  paystack_authorization_code text,
  payment_method text,
  gateway_fee_kobo integer CHECK (gateway_fee_kobo IS NULL OR gateway_fee_kobo >= 0),
  failure_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX payment_transactions_user_created_idx
  ON public.payment_transactions (user_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX payment_transactions_status_created_idx
  ON public.payment_transactions (status, created_at DESC);
--> statement-breakpoint
CREATE INDEX payment_transactions_type_created_idx
  ON public.payment_transactions (type, created_at DESC);
--> statement-breakpoint

CREATE TABLE public.user_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  status public.subscription_status NOT NULL DEFAULT 'pending',
  source varchar(20) NOT NULL DEFAULT 'paystack' CHECK (source IN ('paystack', 'admin')),
  billing_interval varchar(10) CHECK (billing_interval IN ('monthly', 'quarterly')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  paystack_subscription_code text,
  paystack_email_token text,
  paystack_customer_code text,
  paystack_authorization_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX user_subscriptions_user_status_idx
  ON public.user_subscriptions (user_id, status, current_period_end);
--> statement-breakpoint
CREATE UNIQUE INDEX user_subscriptions_one_current_idx
  ON public.user_subscriptions (user_id)
  WHERE status IN ('pending', 'active', 'past_due', 'cancel_at_period_end', 'suspended');
--> statement-breakpoint

CREATE TABLE public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  type public.wallet_transaction_type NOT NULL,
  amount_coins integer NOT NULL CHECK (amount_coins > 0),
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  reference varchar(120) NOT NULL UNIQUE,
  payment_transaction_id uuid REFERENCES public.payment_transactions(id) ON DELETE SET NULL,
  description varchar(300) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX wallet_transactions_user_created_idx
  ON public.wallet_transactions (user_id, created_at DESC);
--> statement-breakpoint

CREATE TABLE public.store_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  product_id uuid REFERENCES public.store_products(id) ON DELETE SET NULL,
  product_code varchar(40) NOT NULL,
  product_name varchar(80) NOT NULL,
  price_coins integer NOT NULL CHECK (price_coins > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  status public.store_purchase_status NOT NULL DEFAULT 'completed',
  reference varchar(120) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX store_purchases_user_created_idx
  ON public.store_purchases (user_id, created_at DESC);
--> statement-breakpoint

CREATE TABLE public.user_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  feature_key varchar(80) NOT NULL,
  source varchar(20) NOT NULL CHECK (source IN ('subscription', 'purchase', 'admin')),
  source_id uuid,
  quantity_remaining integer CHECK (quantity_remaining IS NULL OR quantity_remaining >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX user_entitlements_user_feature_expiry_idx
  ON public.user_entitlements (user_id, feature_key, available_at, expires_at);
--> statement-breakpoint

CREATE TABLE public.subscription_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid REFERENCES public.user_subscriptions(id) ON DELETE SET NULL,
  payment_transaction_id uuid UNIQUE REFERENCES public.payment_transactions(id) ON DELETE SET NULL,
  reference varchar(120) NOT NULL UNIQUE,
  amount_kobo integer NOT NULL CHECK (amount_kobo > 0),
  currency varchar(3) NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  status public.payment_transaction_status NOT NULL,
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE public.payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_fingerprint char(64) NOT NULL UNIQUE,
  event_type varchar(100) NOT NULL,
  reference varchar(120),
  status varchar(20) NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processing', 'processed', 'ignored', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error_code varchar(80),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX payment_webhook_events_status_received_idx
  ON public.payment_webhook_events (status, received_at);
--> statement-breakpoint

CREATE TABLE public.refund_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_transaction_id uuid NOT NULL REFERENCES public.payment_transactions(id) ON DELETE RESTRICT,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount_kobo integer NOT NULL CHECK (amount_kobo > 0),
  reason varchar(500) NOT NULL,
  status public.refund_status NOT NULL DEFAULT 'requested',
  paystack_refund_id text UNIQUE,
  wallet_hold_reference varchar(120) UNIQUE,
  gateway_response_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX refund_records_status_created_idx ON public.refund_records (status, created_at DESC);
--> statement-breakpoint

CREATE TABLE public.monetization_admin_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action varchar(100) NOT NULL,
  reason varchar(500) NOT NULL,
  previous_value jsonb,
  new_value jsonb,
  transaction_reference varchar(120),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX monetization_admin_audit_created_idx
  ON public.monetization_admin_audit_log (created_at DESC);
--> statement-breakpoint

CREATE FUNCTION public.reject_wallet_transaction_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Wallet transaction ledger rows are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wallet_transactions_immutable
BEFORE UPDATE OR DELETE ON public.wallet_transactions
FOR EACH ROW EXECUTE FUNCTION public.reject_wallet_transaction_mutation();
--> statement-breakpoint
CREATE FUNCTION public.reject_monetization_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Monetization audit rows are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER monetization_admin_audit_immutable
BEFORE UPDATE OR DELETE ON public.monetization_admin_audit_log
FOR EACH ROW EXECUTE FUNCTION public.reject_monetization_audit_mutation();
--> statement-breakpoint

INSERT INTO public.subscription_plans (code, name, description, monthly_price_kobo, quarterly_price_kobo, features)
VALUES
  ('free', 'Free', 'The essentials for meeting people.', 0, 0,
   '["20 daily likes","Basic discovery","Messaging mutual matches"]'::jsonb),
  ('plus', 'Cherryy Plus', 'More ways to find the right connection.', 350000, 900000,
   '["Unlimited likes","See who liked you","Advanced filters","Rewind","5 weekly Super Likes","1 monthly Boost","Incognito","Priority visibility"]'::jsonb),
  ('premium', 'Cherryy Premium', 'More visibility and control.', 550000, 1400000,
   '["Everything in Plus","3 monthly Boosts","15 weekly Super Likes","Profile insights","Enhanced browsing controls"]'::jsonb)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.coin_packages (code, name, coins, price_kobo, popular)
VALUES
  ('starter', 'Starter', 500, 50000, false),
  ('regular', 'Regular', 1000, 100000, false),
  ('popular', 'Popular', 2500, 250000, true),
  ('big-pack', 'Big Pack', 5000, 500000, false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.store_products
  (code, name, description, price_coins, entitlement_key, quantity, duration_seconds)
VALUES
  ('profile-boost', 'Profile Boost', 'Increase your profile exposure for 30 minutes.', 500, 'profile_boost', 1, 1800),
  ('super-likes', 'Super Likes', 'Add five Super Likes to your account.', 700, 'super_like', 5, NULL),
  ('profile-spotlight', 'Profile Spotlight', 'Get premium visibility for 60 minutes.', 1000, 'profile_spotlight', 1, 3600),
  ('rewind-pack', 'Rewind Pack', 'Add five rewind opportunities.', 300, 'rewind', 5, NULL)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monetization_admin_audit_log ENABLE ROW LEVEL SECURITY;
