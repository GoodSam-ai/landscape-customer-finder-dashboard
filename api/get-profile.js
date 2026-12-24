const { createClient } = require('@supabase/supabase-js');
const { handleOptions, sanitizeProfile } = require('./_security');

// CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.APP_URL || process.env.DOMAIN || 'https://myworkbids.com',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function createSupabaseAdmin() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase environment variables');
  }
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function authenticateRequest(req) {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }

    const token = authHeader.substring(7);
    const supabase = createSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      return null;
    }

    return {
      user: {
        id: data.user.id,
        email: data.user.email,
      },
      token,
    };
  } catch (err) {
    console.error('Authentication error:', err);
    return null;
  }
}

function handleError(res, error, statusCode = 500) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('API Error:', message);

  res.setHeader('Content-Type', 'application/json');
  Object.entries(corsHeaders).forEach(([key, value]) => {
    res.setHeader(key, value);
  });

  return res.status(statusCode).json({
    success: false,
    error: message,
  });
}

function sendSuccess(res, data = {}, statusCode = 200) {
  res.setHeader('Content-Type', 'application/json');
  Object.entries(corsHeaders).forEach(([key, value]) => {
    res.setHeader(key, value);
  });

  return res.status(statusCode).json({
    success: true,
    data,
  });
}

/**
 * GET /api/get-profile
 * Get authenticated user profile with subscription info
 * Requires authentication
 */
module.exports = async (req, res) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return handleOptions(req, res);
  }

  if (req.method !== 'GET') {
    return handleError(res, 'Method not allowed', 405);
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth) {
      return handleError(res, 'Authentication required', 401);
    }

    const supabase = createSupabaseAdmin();

    const { data: profile, error } = await supabase
      .from('profiles')
      .select(
        `
        id,
        email,
        full_name,
        phone,
        membership_status,
        membership_expires_at,
        free_requests_used,
        total_requests,
        created_at,
        updated_at
      `
      )
      .eq('id', auth.user.id)
      .single();

    if (error || !profile) {
      return handleError(res, 'Profile not found', 404);
    }

    const { data: subscription } = await supabase
      .from('subscriptions')
      .select('id, stripe_price_id, status, current_period_start, current_period_end, cancel_at_period_end')
      .eq('user_id', auth.user.id)
      .maybeSingle();

    const { count: requestCount } = await supabase
      .from('public_records_requests')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.user.id);

    return sendSuccess(res, {
      profile: {
        ...sanitizeProfile(profile),
        subscription: subscription || null,
        requestCount: requestCount || 0,
      },
    });
  } catch (err) {
    return handleError(res, err);
  }
};
