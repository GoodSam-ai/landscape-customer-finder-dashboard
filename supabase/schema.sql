-- ============================================================================
-- WorkBids Pro - Supabase SQL Migration
-- Public Records Request Platform for Florida Government Agencies
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. PROFILES TABLE (extends auth.users)
-- ============================================================================

CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(255),
  phone VARCHAR(20),
  membership_status TEXT NOT NULL DEFAULT 'free' CHECK (membership_status IN ('free', 'active', 'expired', 'cancelled')),
  membership_expires_at TIMESTAMPTZ,
  stripe_customer_id VARCHAR(255) UNIQUE,
  free_requests_used INTEGER NOT NULL DEFAULT 0 CHECK (free_requests_used >= 0),
  total_requests INTEGER NOT NULL DEFAULT 0 CHECK (total_requests >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for profiles
CREATE INDEX idx_profiles_email ON profiles(email);
CREATE INDEX idx_profiles_stripe_customer_id ON profiles(stripe_customer_id);
CREATE INDEX idx_profiles_membership_status ON profiles(membership_status);
CREATE INDEX idx_profiles_created_at ON profiles(created_at);

-- ============================================================================
-- 2. ANONYMOUS_REQUESTS TABLE (tracks pre-signup usage)
-- ============================================================================

CREATE TABLE IF NOT EXISTS anonymous_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  fingerprint TEXT NOT NULL UNIQUE,
  ip_address INET,
  requests_used INTEGER NOT NULL DEFAULT 0 CHECK (requests_used >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for anonymous_requests
CREATE INDEX idx_anonymous_requests_fingerprint ON anonymous_requests(fingerprint);
CREATE INDEX idx_anonymous_requests_ip_address ON anonymous_requests(ip_address);
CREATE INDEX idx_anonymous_requests_created_at ON anonymous_requests(created_at);

-- ============================================================================
-- 3. FLORIDA_AGENCIES TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS florida_agencies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL UNIQUE,
  short_name VARCHAR(50) NOT NULL,
  department VARCHAR(255),
  email VARCHAR(255),
  phone VARCHAR(20),
  website VARCHAR(500),
  mailing_address TEXT,
  fee_schedule JSONB DEFAULT '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}',
  stripe_connect_account_id VARCHAR(255) UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for florida_agencies
CREATE INDEX idx_florida_agencies_short_name ON florida_agencies(short_name);
CREATE INDEX idx_florida_agencies_is_active ON florida_agencies(is_active);
CREATE INDEX idx_florida_agencies_stripe_connect_account_id ON florida_agencies(stripe_connect_account_id);
CREATE INDEX idx_florida_agencies_created_at ON florida_agencies(created_at);

-- ============================================================================
-- 4. PUBLIC_RECORDS_REQUESTS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public_records_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  anonymous_fingerprint TEXT REFERENCES anonymous_requests(fingerprint) ON DELETE SET NULL,
  agency_id UUID NOT NULL REFERENCES florida_agencies(id) ON DELETE RESTRICT,
  request_type TEXT NOT NULL DEFAULT 'standard' CHECK (request_type IN ('standard', 'expedited')),
  subject VARCHAR(500) NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'processing', 'fulfilled', 'denied', 'appealed')),
  agency_fee DECIMAL(10, 2),
  platform_fee DECIMAL(10, 2),
  total_charged DECIMAL(10, 2),
  stripe_payment_intent_id VARCHAR(255) UNIQUE,
  response_documents JSONB DEFAULT '[]'::jsonb,
  submitted_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_or_anonymous CHECK ((user_id IS NOT NULL) OR (anonymous_fingerprint IS NOT NULL))
);

-- Indexes for public_records_requests
CREATE INDEX idx_public_records_requests_user_id ON public_records_requests(user_id);
CREATE INDEX idx_public_records_requests_agency_id ON public_records_requests(agency_id);
CREATE INDEX idx_public_records_requests_status ON public_records_requests(status);
CREATE INDEX idx_public_records_requests_stripe_payment_intent_id ON public_records_requests(stripe_payment_intent_id);
CREATE INDEX idx_public_records_requests_submitted_at ON public_records_requests(submitted_at);
CREATE INDEX idx_public_records_requests_created_at ON public_records_requests(created_at);
CREATE INDEX idx_public_records_requests_user_agency ON public_records_requests(user_id, agency_id);

-- ============================================================================
-- 5. PAYMENTS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  request_id UUID REFERENCES public_records_requests(id) ON DELETE SET NULL,
  payment_type TEXT NOT NULL CHECK (payment_type IN ('membership', 'request_fee')),
  amount DECIMAL(10, 2) NOT NULL CHECK (amount > 0),
  platform_fee DECIMAL(10, 2) DEFAULT 0 CHECK (platform_fee >= 0),
  stripe_payment_intent_id VARCHAR(255) NOT NULL UNIQUE,
  stripe_charge_id VARCHAR(255) UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for payments
CREATE INDEX idx_payments_user_id ON payments(user_id);
CREATE INDEX idx_payments_request_id ON payments(request_id);
CREATE INDEX idx_payments_status ON payments(status);
CREATE INDEX idx_payments_stripe_payment_intent_id ON payments(stripe_payment_intent_id);
CREATE INDEX idx_payments_stripe_charge_id ON payments(stripe_charge_id);
CREATE INDEX idx_payments_created_at ON payments(created_at);
CREATE INDEX idx_payments_user_status ON payments(user_id, status);

-- ============================================================================
-- 6. SUBSCRIPTIONS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  stripe_subscription_id VARCHAR(255) NOT NULL UNIQUE,
  stripe_price_id VARCHAR(255) NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'cancelled', 'expired')),
  current_period_start TIMESTAMPTZ NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL,
  cancel_at_period_end BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for subscriptions
CREATE INDEX idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_status ON subscriptions(status);
CREATE INDEX idx_subscriptions_stripe_subscription_id ON subscriptions(stripe_subscription_id);
CREATE INDEX idx_subscriptions_current_period_end ON subscriptions(current_period_end);

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Trigger: Auto-create profile when user signs up via auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email)
  VALUES (new.id, new.email)
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Trigger: Update updated_at on profiles
CREATE OR REPLACE FUNCTION public.handle_updated_at_profiles()
RETURNS TRIGGER AS $$
BEGIN
  new.updated_at = NOW();
  RETURN new;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_profiles_updated_at ON profiles;
CREATE TRIGGER on_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at_profiles();

-- Trigger: Update updated_at on florida_agencies
CREATE OR REPLACE FUNCTION public.handle_updated_at_florida_agencies()
RETURNS TRIGGER AS $$
BEGIN
  new.updated_at = NOW();
  RETURN new;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_florida_agencies_updated_at ON florida_agencies;
CREATE TRIGGER on_florida_agencies_updated_at
  BEFORE UPDATE ON florida_agencies
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at_florida_agencies();

-- Trigger: Update updated_at on public_records_requests
CREATE OR REPLACE FUNCTION public.handle_updated_at_public_records_requests()
RETURNS TRIGGER AS $$
BEGIN
  new.updated_at = NOW();
  RETURN new;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_public_records_requests_updated_at ON public_records_requests;
CREATE TRIGGER on_public_records_requests_updated_at
  BEFORE UPDATE ON public_records_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at_public_records_requests();

-- Trigger: Update updated_at on payments
CREATE OR REPLACE FUNCTION public.handle_updated_at_payments()
RETURNS TRIGGER AS $$
BEGIN
  new.updated_at = NOW();
  RETURN new;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_payments_updated_at ON payments;
CREATE TRIGGER on_payments_updated_at
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at_payments();

-- Trigger: Update updated_at on subscriptions
CREATE OR REPLACE FUNCTION public.handle_updated_at_subscriptions()
RETURNS TRIGGER AS $$
BEGIN
  new.updated_at = NOW();
  RETURN new;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_subscriptions_updated_at ON subscriptions;
CREATE TRIGGER on_subscriptions_updated_at
  BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at_subscriptions();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

-- Enable RLS on all tables
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE anonymous_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE florida_agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_records_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

-- PROFILES: Users can only view/update their own profile
CREATE POLICY "Users can view own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- ANONYMOUS_REQUESTS: No direct user access (managed server-side)
CREATE POLICY "No direct user access to anonymous_requests"
  ON anonymous_requests FOR ALL
  USING (FALSE);

-- FLORIDA_AGENCIES: Public read-only access
CREATE POLICY "Anyone can view active agencies"
  ON florida_agencies FOR SELECT
  USING (is_active = TRUE);

-- PUBLIC_RECORDS_REQUESTS: Users can only view/edit their own requests
CREATE POLICY "Users can view own requests"
  ON public_records_requests FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own requests"
  ON public_records_requests FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own draft requests"
  ON public_records_requests FOR UPDATE
  USING (auth.uid() = user_id AND status = 'draft')
  WITH CHECK (auth.uid() = user_id AND status IN ('draft', 'submitted'));

-- PAYMENTS: Users can only view their own payments
CREATE POLICY "Users can view own payments"
  ON payments FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users cannot directly insert payments"
  ON payments FOR INSERT
  WITH CHECK (FALSE);

-- SUBSCRIPTIONS: Users can only view their own subscription
CREATE POLICY "Users can view own subscription"
  ON subscriptions FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users cannot directly manage subscriptions"
  ON subscriptions FOR INSERT
  WITH CHECK (FALSE);

CREATE POLICY "Users cannot directly update subscriptions"
  ON subscriptions FOR UPDATE
  USING (FALSE);

-- ============================================================================
-- SEED DATA: Florida Government Agencies (10 real agencies)
-- ============================================================================

INSERT INTO florida_agencies (
  name,
  short_name,
  department,
  email,
  phone,
  website,
  mailing_address,
  fee_schedule,
  is_active
) VALUES
(
  'Florida Department of State',
  'DOS',
  'Executive Branch',
  'public.records@dos.myflorida.com',
  '(850) 245-6000',
  'https://www.dos.myflorida.com',
  '500 South Bronough Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Environmental Protection',
  'DEP',
  'Environment',
  'public.records@dep.myflorida.com',
  '(850) 245-2118',
  'https://www.dep.myflorida.com',
  '3900 Commonwealth Boulevard, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Transportation',
  'FDOT',
  'Infrastructure',
  'public.records@dot.state.fl.us',
  '(850) 414-4500',
  'https://www.fdot.gov',
  '605 Suwannee Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Health',
  'DOH',
  'Health',
  'public.records@flhealth.gov',
  '(850) 245-4444',
  'https://www.floridahealth.gov',
  '4052 Bald Cypress Way, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Education',
  'DOE',
  'Education',
  'public.records@fldoe.org',
  '(850) 245-0505',
  'https://www.fldoe.org',
  '325 West Gaines Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Revenue',
  'DOR',
  'Revenue & Taxation',
  'public.records@flrevenue.com',
  '(850) 488-6800',
  'https://flrevenue.com',
  '200 East Gaines Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Corrections',
  'DOC',
  'Public Safety',
  'public.records@fdc.myflorida.com',
  '(850) 488-5021',
  'https://www.fdc.myflorida.com',
  '501 South Calhoun Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Department of Management Services',
  'DMS',
  'Administration',
  'public.records@dms.myflorida.com',
  '(850) 488-8440',
  'https://www.dms.myflorida.com',
  '4050 Esplanade Way, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Elections Office',
  'ELECTIONS',
  'Elections',
  'public.records@elections.myflorida.com',
  '(850) 245-6210',
  'https://dos.myflorida.com/elections',
  '850 Centre Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
),
(
  'Florida Office of Inspector General',
  'OIG',
  'Oversight',
  'public.records@ig.myflorida.com',
  '(850) 414-3600',
  'https://ig.myflorida.com',
  '500 South Bronough Street, Tallahassee, FL 32399',
  '{"standard_copy": 0.15, "certified_copy": 0.25, "search_time": 0, "processing": 0}'::jsonb,
  TRUE
);

-- ============================================================================
-- COMMENTS (for documentation)
-- ============================================================================

COMMENT ON TABLE profiles IS 'User profiles extending auth.users with public records request metadata';
COMMENT ON COLUMN profiles.membership_status IS 'Subscription status: free, active, expired, or cancelled';
COMMENT ON COLUMN profiles.free_requests_used IS 'Number of free requests used (max 4 per free account)';

COMMENT ON TABLE anonymous_requests IS 'Tracking for single free request before signup (IP/fingerprint based)';
COMMENT ON COLUMN anonymous_requests.fingerprint IS 'Browser fingerprint hash for identifying returning users';

COMMENT ON TABLE florida_agencies IS 'Florida government agencies authorized for public records requests';
COMMENT ON COLUMN florida_agencies.fee_schedule IS 'JSON object with agency-specific fee structure';
COMMENT ON COLUMN florida_agencies.stripe_connect_account_id IS 'Stripe Connect account for agency fee payouts';

COMMENT ON TABLE public_records_requests IS 'Core public records requests submitted by users';
COMMENT ON COLUMN public_records_requests.platform_fee IS 'WorkBids Pro 10% platform fee calculated from agency_fee';
COMMENT ON COLUMN public_records_requests.response_documents IS 'JSON array of fulfilled document metadata';

COMMENT ON TABLE payments IS 'All payment transactions for memberships and request fees';
COMMENT ON COLUMN payments.platform_fee IS 'WorkBids Pro commission on request fee payments';

COMMENT ON TABLE subscriptions IS 'Active Stripe subscriptions for paid membership';
COMMENT ON COLUMN subscriptions.cancel_at_period_end IS 'If true, subscription will not renew after current period';

-- ============================================================================
-- GRANTS FOR ANON ROLE (if using Supabase auth)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon;
GRANT SELECT ON florida_agencies TO anon;
