const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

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

/**
 * POST /api/manage-subscription
 * Creates a Stripe billing portal session for customer to manage subscription
 * Accepts: { userId }
 * Returns: { url }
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
    const { userId } = body;

    if (userId && userId !== user.id) {
      return res.status(403).json({
        error: 'Cannot manage another user subscription',
      });
    }

    // Get user's Stripe customer ID
    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('stripe_customer_id')
      .eq('id', user.id)
      .single();

    if (profileError) {
      return res.status(404).json({
        error: 'User profile not found',
      });
    }

    if (!profileData?.stripe_customer_id) {
      return res.status(400).json({
        error: 'User does not have an associated Stripe customer',
      });
    }

    // Create billing portal session
    const session = await stripe.billingPortal.sessions.create({
      customer: profileData.stripe_customer_id,
      return_url: `${APP_URL}/dashboard?section=billing`,
    });

    return res.status(200).json({
      url: session.url,
    });
  } catch (error) {
    console.error('Manage billing portal error:', error);
    return res.status(500).json({
      error: 'Failed to create billing portal session',
      message: error.message,
    });
  }
};
