const { createClient } = require('@supabase/supabase-js');
const { getClientIp, handleOptions, sumAnonymousUsage } = require('./_security');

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

function validateFingerprint(fingerprint) {
  if (!fingerprint || typeof fingerprint !== 'string') {
    return false;
  }
  return /^[a-zA-Z0-9_-]{32,64}$/.test(fingerprint);
}

async function getAnonymousUsageRows(supabase, clientIp) {
  const { data, error } = await supabase
    .from('anonymous_requests')
    .select('fingerprint, ip_address, requests_used')
    .eq('ip_address', clientIp);

  if (error) {
    throw new Error(`Failed to load anonymous usage: ${error.message}`);
  }

  return data || [];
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
 * GET /api/get-usage
 * Get usage stats for current user or anonymous via fingerprint
 * Can be called with auth token or with fingerprint parameter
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
    // Parse query parameters
    const url = new URL(req.url, `http://${req.headers.host}`);
    const fingerprint = url.searchParams.get('fingerprint') || null;

    // Determine if request is authenticated or anonymous
    const auth = await authenticateRequest(req);

    if (!auth && !fingerprint) {
      return handleError(res, 'Authentication or fingerprint required', 401);
    }

    if (!auth && fingerprint && !validateFingerprint(fingerprint)) {
      return handleError(res, 'Invalid fingerprint', 400);
    }

    const supabase = createSupabaseAdmin();

    let stats = {
      freeRequestsUsed: 0,
      freeRequestsLimit: 5,
      membershipStatus: 'free',
      canSubmitFree: false,
    };

    if (auth) {
      // Authenticated user
      const { data: profileData } = await supabase
        .from('profiles')
        .select('free_requests_used, membership_status, total_requests')
        .eq('id', auth.user.id)
        .single();

      if (profileData) {
        const limit = 5;
        const hasMembership = profileData.membership_status === 'active';
        stats = {
          freeRequestsUsed: profileData.free_requests_used,
          freeRequestsLimit: limit,
          membershipStatus: profileData.membership_status || 'free',
          canSubmitFree: hasMembership || profileData.free_requests_used < limit,
          totalRequests: profileData.total_requests || 0,
        };
      }
    } else if (validateFingerprint(fingerprint)) {
      const clientIp = getClientIp(req);
      if (!clientIp) {
        return handleError(res, 'Unable to determine client IP', 400);
      }

      // Anonymous user
      const { data: anonData } = await supabase
        .from('anonymous_requests')
        .select('requests_used, ip_address')
        .eq('fingerprint', fingerprint)
        .maybeSingle();

      if (anonData?.ip_address && anonData.ip_address !== clientIp) {
        return handleError(res, 'Fingerprint does not match this anonymous session', 403);
      }

      if (anonData && !anonData.ip_address) {
        await supabase
          .from('anonymous_requests')
          .update({ ip_address: clientIp })
          .eq('fingerprint', fingerprint);
      }

      const ipRows = await getAnonymousUsageRows(supabase, clientIp);

      const limit = 5;
      const used = sumAnonymousUsage(ipRows);

      stats = {
        freeRequestsUsed: used,
        freeRequestsLimit: limit,
        membershipStatus: 'anonymous',
        canSubmitFree: used < limit,
        totalRequests: used,
      };
    }

    return sendSuccess(res, stats);
  } catch (err) {
    return handleError(res, err);
  }
};
