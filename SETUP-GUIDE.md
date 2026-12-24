# WorkBids Pro - Integration Guide

Complete setup guide for Douglas to integrate Supabase authentication and Stripe payments into WorkBids Pro.

**Estimated time:** 2-3 hours for complete setup and testing

---

## Table of Contents

1. [Supabase Setup](#supabase-setup)
2. [Stripe Setup](#stripe-setup)
3. [Vercel Configuration](#vercel-configuration)
4. [API Implementation](#api-implementation)
5. [Frontend Integration](#frontend-integration)
6. [Testing the Complete Flow](#testing-the-complete-flow)
7. [Post-Launch Checklist](#post-launch-checklist)

---

## Supabase Setup

### Step 1: Create Supabase Project

1. Go to [https://app.supabase.com](https://app.supabase.com)
2. Sign in or create account
3. Click **New Project**
4. Fill in:
   - **Name:** WorkBids Pro
   - **Database Password:** Generate strong password, save it securely
   - **Region:** Select closest to your users (us-east-1, eu-west-1, etc.)
   - **Pricing Plan:** Free tier is fine for development; upgrade to Pro for production
5. Click **Create new project**
6. Wait 1-2 minutes for database to initialize

### Step 2: Get API Keys

1. Once project is ready, go to **Settings** → **API**
2. Copy these values and save to your `.env.local` file:
   - **Project URL** → `SUPABASE_URL`
   - **anon public key** → `SUPABASE_ANON_KEY`
   - **service_role key** → `SUPABASE_SERVICE_ROLE_KEY`

### Step 3: Create Database Schema

The app needs three main tables: `users`, `user_profiles`, and `subscriptions`.

1. Go to **SQL Editor** in Supabase dashboard
2. Click **New query**
3. Paste the following SQL and execute:

```sql
-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table (extends Supabase auth)
CREATE TABLE users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer', 'contractor', 'admin')),
  stripe_customer_id TEXT,
  stripe_connect_account_id TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW())
);

-- User profiles table
CREATE TABLE user_profiles (
  id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company TEXT,
  location TEXT,
  bio TEXT,
  website TEXT,
  phone TEXT,
  avatar_url TEXT,
  legal_name TEXT,
  tax_id TEXT,
  stripe_onboarding_completed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW())
);

-- Subscriptions table
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT UUID_GENERATE_V4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stripe_subscription_id TEXT UNIQUE,
  stripe_price_id TEXT,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'past_due', 'canceled', 'inactive')),
  plan_type TEXT CHECK (plan_type IN ('basic', 'professional', 'enterprise')),
  current_period_start TIMESTAMP WITH TIME ZONE,
  current_period_end TIMESTAMP WITH TIME ZONE,
  cancel_at_period_end BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW())
);

-- Bid submissions (existing, add Stripe fields if needed)
CREATE TABLE IF NOT EXISTS bids (
  id UUID PRIMARY KEY DEFAULT UUID_GENERATE_V4(),
  bid_id TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  amount DECIMAL(10, 2) NOT NULL,
  status TEXT DEFAULT 'submitted',
  stripe_charge_id TEXT,
  paid_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW())
);

-- Payment logs for audit trail
CREATE TABLE payment_logs (
  id UUID PRIMARY KEY DEFAULT UUID_GENERATE_V4(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  stripe_event_id TEXT,
  event_type TEXT NOT NULL,
  amount DECIMAL(10, 2),
  currency TEXT DEFAULT 'USD',
  status TEXT,
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc', NOW())
);

-- Create indexes for common queries
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_stripe_customer_id ON users(stripe_customer_id);
CREATE INDEX idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_stripe_id ON subscriptions(stripe_subscription_id);
CREATE INDEX idx_bids_user_id ON bids(user_id);
CREATE INDEX idx_bids_stripe_charge ON bids(stripe_charge_id);
CREATE INDEX idx_payment_logs_user_id ON payment_logs(user_id);
CREATE INDEX idx_payment_logs_stripe_event ON payment_logs(stripe_event_id);

-- Enable Row Level Security
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_logs ENABLE ROW LEVEL SECURITY;

-- Users can read all users (for public profiles)
CREATE POLICY "Users can read all users"
  ON users FOR SELECT
  USING (true);

-- Users can update their own profile
CREATE POLICY "Users can update own profile"
  ON users FOR UPDATE
  USING (auth.uid() = id);

-- Users can read own profile
CREATE POLICY "Users can read own profile"
  ON user_profiles FOR SELECT
  USING (id = auth.uid());

-- Users can update own profile details
CREATE POLICY "Users can update own profile details"
  ON user_profiles FOR UPDATE
  USING (id = auth.uid());

-- Users can read own subscriptions
CREATE POLICY "Users can read own subscriptions"
  ON subscriptions FOR SELECT
  USING (user_id = auth.uid());

-- Users can read own bids
CREATE POLICY "Users can read own bids"
  ON bids FOR SELECT
  USING (user_id = auth.uid());
```

4. If there are errors, check that all extensions are available
5. The schema is now ready

### Step 4: Enable Google OAuth (Optional but Recommended)

1. Go to **Authentication** → **Providers**
2. Click **Google**
3. Paste your Google OAuth credentials (you'll set this up if needed)
4. Enable the provider
5. Users can now sign in with Google

---

## Stripe Setup

### Step 1: Create Stripe Account

1. Go to [https://dashboard.stripe.com/register](https://dashboard.stripe.com/register)
2. Sign up with your email
3. Complete business verification
4. Select "Contractor payments" or similar for use case

### Step 2: Get API Keys

1. Go to **Developers** → **API keys**
2. Make sure you're in **Test Mode** (toggle at top right)
3. Copy:
   - **Publishable key** (starts with `pk_test_`) → `STRIPE_PUBLISHABLE_KEY`
   - **Secret key** (starts with `sk_test_`) → `STRIPE_SECRET_KEY`
4. Save to `.env.local`

**Important:** Never commit secret keys to git. Use `.env.local` which should be in `.gitignore`.

### Step 3: Create Products and Prices

1. Go to **Products** in Stripe dashboard
2. Click **Add product**
3. Create at least one product:
   - **Name:** Bid Submission (or "Professional Plan", etc.)
   - **Type:** Service
   - **Price:** $29 (or your amount)
   - **Billing period:** One-time (or Monthly for subscriptions)
4. Copy the **Price ID** (format: `price_xxx...`) → `STRIPE_PRICE_ID` in `.env.local`
5. Save

### Step 4: Set Up Webhooks

Webhooks allow Stripe to notify your app of payment events.

1. Go to **Developers** → **Webhooks**
2. Click **Add endpoint**
3. For **Endpoint URL** enter: `https://your-domain.vercel.app/api/webhook-stripe`
   - (Replace `your-domain` with your actual Vercel deployment URL)
4. Under **Events to send**, select:
   - `invoice.payment_succeeded`
   - `invoice.payment_failed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `charge.refunded`
5. Click **Add endpoint**
6. Once created, click the endpoint to view it
7. Copy **Signing secret** (starts with `whsec_test_`) → `STRIPE_WEBHOOK_SECRET` in `.env.local`

### Step 5: Set Up Stripe Connect (For Contractor Payouts)

If you're supporting contractor payments:

1. Go to **Settings** → **Connect Settings**
2. Enable Stripe Connect for your account
3. Configure your platform settings:
   - Platform name: WorkBids Pro
   - Support email: your-email@example.com
   - Support website: https://workbids.com
4. Go back to **Webhooks** section
5. Add a second endpoint for Connect webhooks:
   - **URL:** `https://your-domain.vercel.app/api/webhook-connect`
   - **Events:** Account events (account.updated, payout.paid, payout.failed, etc.)
6. Copy **Connect webhook signing secret** → `STRIPE_CONNECT_WEBHOOK_SECRET`

---

## Vercel Configuration

### Step 1: Connect Repository

1. Go to [https://vercel.com/dashboard](https://vercel.com/dashboard)
2. Click **Add New** → **Project**
3. Select your GitHub/GitLab repository with WorkBids Pro
4. Click **Import**

### Step 2: Set Environment Variables

1. In the Vercel project settings, go to **Settings** → **Environment Variables**
2. Add each variable from your `.env.local`:

| Variable | Value |
|----------|-------|
| `SUPABASE_URL` | Your Supabase URL |
| `SUPABASE_ANON_KEY` | Your Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase service role key |
| `STRIPE_PUBLISHABLE_KEY` | Your Stripe publishable key |
| `STRIPE_SECRET_KEY` | Your Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | Your Stripe webhook secret |
| `STRIPE_PRICE_ID` | Your price ID |
| `APP_URL` | `https://your-domain.vercel.app` |

3. For each variable:
   - Paste the value
   - Check **Production** if it should be available in production
   - Check **Preview** if it should be available in preview deployments
   - Click **Save**

### Step 3: Update Webhook URLs

Once you have your Vercel deployment URL:

1. Go back to Stripe dashboard
2. Go to **Developers** → **Webhooks**
3. Edit the webhook endpoint:
   - Update the URL to match your actual Vercel domain
   - Save

---

## API Implementation

### Step 1: Create the `/api` Directory

1. In your project root, create folder: `/api`
2. This is where all serverless functions live

### Step 2: Create Core API Functions

Copy the template from `api-directory-structure.md` for each function.

**Minimum required functions:**
- `/api/create-checkout-session.js` - Stripe checkout
- `/api/webhook-stripe.js` - Webhook handler
- `/api/get-user-profile.js` - User data retrieval
- `/api/update-user-profile.js` - Profile updates

See the `api-directory-structure.md` file for detailed specifications and example code.

### Step 3: Implement Environment Variable Access

In each API file, access variables like:

```javascript
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stripeKey = process.env.STRIPE_SECRET_KEY;
```

Vercel automatically injects these at runtime.

---

## Frontend Integration

### Step 1: Add CDN Scripts to app.html

Add this to the `<head>` of your `app.html`:

```html
<!-- Supabase -->
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.38.4"></script>

<!-- Stripe -->
<script src="https://js.stripe.com/v3/"></script>

<!-- App Configuration -->
<script>
  // Initialize Supabase
  const SUPABASE_URL = '{{ NEXT_PUBLIC_SUPABASE_URL }}';
  const SUPABASE_ANON_KEY = '{{ NEXT_PUBLIC_SUPABASE_ANON_KEY }}';
  const STRIPE_PUBLISHABLE_KEY = '{{ NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY }}';

  // Initialize Supabase client
  const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // Initialize Stripe
  const stripe = Stripe(STRIPE_PUBLISHABLE_KEY);
</script>
```

### Step 2: Update Your Authentication Code

Replace any existing auth code with:

```javascript
// Sign up
async function signUp(email, password) {
  const { data, error } = await supabaseClient.auth.signUp({
    email: email,
    password: password
  });
  if (error) throw error;
  return data.user;
}

// Sign in
async function signIn(email, password) {
  const { data, error } = await supabaseClient.auth.signInWithPassword({
    email: email,
    password: password
  });
  if (error) throw error;
  return data.session;
}

// Get current user
async function getCurrentUser() {
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) throw error;
  return data.session?.user;
}

// Sign out
async function signOut() {
  const { error } = await supabaseClient.auth.signOut();
  if (error) throw error;
}

// Listen for auth changes
supabaseClient.auth.onAuthStateChange((event, session) => {
  if (session) {
    console.log('User logged in:', session.user.email);
    // Update UI, fetch user profile, etc.
  } else {
    console.log('User logged out');
    // Clear UI, redirect to login
  }
});
```

### Step 3: Implement Checkout Flow

```javascript
// Create checkout session
async function createCheckout(priceId) {
  const user = await getCurrentUser();
  if (!user) throw new Error('User not logged in');

  const response = await fetch('/api/create-checkout-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${(await supabaseClient.auth.getSession()).data.session.access_token}`
    },
    body: JSON.stringify({
      priceId: priceId,
      userId: user.id,
      email: user.email,
      successUrl: window.location.href + '?checkout=success',
      cancelUrl: window.location.href + '?checkout=canceled'
    })
  });

  const { url } = await response.json();
  
  // Redirect to Stripe Checkout
  window.location.href = url;
}
```

---

## Testing the Complete Flow

### Local Testing

1. Create `.env.local` in project root:
```bash
cp env.example .env.local
```

2. Fill in all values from Supabase and Stripe

3. Start development server:
```bash
npm run dev
```

4. Test in browser at `http://localhost:3000`

### Test Stripe Payment

Use Stripe's test card numbers:
- **Success:** `4242 4242 4242 4242`
- **Decline:** `4000 0000 0000 0002`
- **Requires auth:** `4000 0025 0000 3155`

Expiry: Any future date
CVC: Any 3 digits

### Test Webhook Locally

1. Install Stripe CLI: https://stripe.com/docs/stripe-cli
2. Authenticate:
   ```bash
   stripe login
   ```
3. Forward webhooks:
   ```bash
   stripe listen --forward-to localhost:3000/api/webhook-stripe
   ```
4. Copy the signing secret and add to `.env.local`:
   ```
   STRIPE_WEBHOOK_SECRET=whsec_test_...
   ```
5. Trigger test events:
   ```bash
   stripe trigger payment_intent.succeeded
   ```

### End-to-End Test Checklist

- [ ] User can sign up with email/password
- [ ] User can sign in
- [ ] User can update profile
- [ ] User can initiate checkout (see Stripe success page)
- [ ] Webhook receives payment confirmation
- [ ] User subscription status updates in Supabase
- [ ] User can access paid features
- [ ] User can sign out

---

## Post-Launch Checklist

### Before Going to Production

- [ ] Replace all `test` keys with `live` keys in Stripe dashboard
- [ ] Update Stripe webhooks to production URLs
- [ ] Update Vercel environment variables with live keys
- [ ] Enable HTTPS (automatic on Vercel)
- [ ] Test payment flow end-to-end with live keys
- [ ] Set up Stripe monitoring/alerts
- [ ] Configure Supabase backup settings
- [ ] Enable Supabase audit logs
- [ ] Set up logging/error tracking (e.g., Sentry)
- [ ] Review security settings on both platforms

### Going Live

1. Deploy to production:
   ```bash
   git push origin main
   ```

2. Verify deployment:
   - Check Vercel deployment logs
   - Test all API endpoints
   - Verify webhook connectivity in Stripe dashboard

3. Update DNS if using custom domain:
   - Vercel provides CNAME records
   - Point your domain to Vercel

4. Monitor for issues:
   - Check Stripe webhook delivery logs
   - Monitor Supabase logs
   - Watch for payment failures

### Ongoing Maintenance

- Monitor failed webhooks in Stripe dashboard
- Review payment logs weekly
- Check Supabase for any quota issues
- Keep dependencies updated
- Test webhook replay functionality monthly
- Review and update pricing as needed

---

## Troubleshooting

### Webhook Not Triggering

1. Check Stripe dashboard → Webhooks → endpoint logs
2. Verify endpoint URL is correct
3. Verify signing secret is correct in `.env`
4. Check API function logs in Vercel

### User Profile Not Saving

1. Verify `SUPABASE_SERVICE_ROLE_KEY` is correct
2. Check Supabase RLS policies
3. Review Supabase table structure

### Checkout Session Fails

1. Verify `STRIPE_SECRET_KEY` is correct
2. Verify `STRIPE_PRICE_ID` exists in Stripe dashboard
3. Check API logs in Vercel for error details

### Auth Not Working

1. Verify `SUPABASE_URL` and `SUPABASE_ANON_KEY`
2. Check Supabase auth settings
3. Verify JWT token format

---

## Support Resources

- **Supabase Docs:** https://supabase.com/docs
- **Stripe Docs:** https://stripe.com/docs
- **Vercel Docs:** https://vercel.com/docs
- **Stripe API Reference:** https://stripe.com/docs/api
- **Supabase Forum:** https://github.com/supabase/supabase/discussions
- **Stripe Support:** https://support.stripe.com

---

**Last Updated:** April 2026
