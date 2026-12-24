const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, getAppOrigin: getSecurityAppOrigin, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const STRIPE_PRICE_ID = process.env.STRIPE_PRICE_ID;
const APP_URL = process.env.APP_URL || process.env.DOMAIN || 'https://myworkbids.com';

async function authenticateRequest(req) {
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.substring(7);
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }

  return data.user;
}

function getAppOrigin() {
  return getSecurityAppOrigin();
}

function buildCheckoutUrls(returnUrl) {
  const appOrigin = getAppOrigin();

  if (!returnUrl) {
    return {
      successUrl: `${APP_URL}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${APP_URL}/?checkout=cancelled`,
    };
  }

  let candidateUrl;

  try {
    candidateUrl = new URL(returnUrl, appOrigin);
  } catch (error) {
    candidateUrl = null;
  }

  if (!candidateUrl || candidateUrl.origin !== appOrigin) {
    return {
      successUrl: `${APP_URL}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${APP_URL}/?checkout=cancelled`,
    };
  }

  const success = new URL(candidateUrl.toString());
  success.searchParams.set('checkout', 'success');
  success.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}');

  const cancel = new URL(candidateUrl.toString());
  cancel.searchParams.set('checkout', 'cancelled');

  return {
    successUrl: success.toString(),
    cancelUrl: cancel.toString(),
  };
}

/**
 * POST /api/create-checkout-session
 * Creates a Stripe Checkout session for the $10/year subscription
 * Accepts: { userId, email, returnUrl }
 * Returns: { sessionId, url }
 */
module.exports = async (req, res) => {
  applyApiHeaders(req, res, {
    methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
    headers:
      'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
  });

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res, {
      methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
      headers:
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      error: 'Method not allowed. Use POST requests.',
    });
  }

  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({
        error: 'Authentication required',
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { userId, email, returnUrl } = body;

    if (userId && userId !== user.id) {
      return res.status(403).json({
        error: 'Cannot create checkout for another user',
      });
    }

    // Get or create Stripe customer
    let stripeCustomerId = null;

    // Check if user already has a Stripe customer ID in their profile
    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('stripe_customer_id, email')
      .eq('id', user.id)
      .single();

    if (profileError && profileError.code !== 'PGRST116') {
      throw new Error(`Supabase profile fetch error: ${profileError.message}`);
    }

    if (profileData?.stripe_customer_id) {
      stripeCustomerId = profileData.stripe_customer_id;
    } else {
      const customerEmail = user.email || profileData?.email || email;

      if (!customerEmail) {
        return res.status(400).json({
          error: 'Missing account email address',
        });
      }

      // Create a new Stripe customer
      const customer = await stripe.customers.create({
        email: customerEmail,
        metadata: {
          userId: user.id,
          platform: 'workbids_pro',
        },
      });
      stripeCustomerId = customer.id;

      // Store the Stripe customer ID in the user's profile
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ stripe_customer_id: stripeCustomerId })
        .eq('id', user.id);

      if (updateError) {
        throw new Error(`Failed to store Stripe customer ID: ${updateError.message}`);
      }
    }

    const { successUrl, cancelUrl } = buildCheckoutUrls(returnUrl);

    const session = await stripe.checkout.sessions.create({
      customer: stripeCustomerId,
      mode: 'subscription',
      line_items: [
        {
          price: STRIPE_PRICE_ID,
          quantity: 1,
        },
      ],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        userId: user.id,
        platform: 'workbids_pro',
      },
    });

    return res.status(200).json({
      sessionId: session.id,
      url: session.url,
    });
  } catch (error) {
    console.error('Create checkout session error:', error);
    return res.status(500).json({
      error: 'Failed to create checkout session',
      message: error.message,
    });
  }
};
