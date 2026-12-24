const { createClient } = require('@supabase/supabase-js');
const { handleOptions, parseBoundedInteger } = require('./_security');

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

function getPaginationMetadata(page, pageSize, totalCount) {
  const totalPages = Math.ceil(totalCount / pageSize);
  return {
    page,
    pageSize,
    totalCount,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  };
}

function formatDatabaseError(error) {
  if (!error) return 'Unknown database error';

  if (error.message.includes('UNIQUE constraint failed')) {
    return 'This record already exists';
  }
  if (error.message.includes('FOREIGN KEY constraint failed')) {
    return 'Referenced record not found';
  }
  if (error.message.includes('NOT NULL constraint failed')) {
    return 'Missing required field';
  }

  return error.message || 'Database operation failed';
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
 * GET /api/get-requests
 * Get current user's requests with pagination and filters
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

    // Parse query parameters
    const url = new URL(req.url, `http://${req.headers.host}`);
    const page = parseBoundedInteger(url.searchParams.get('page'), {
      fallback: 1,
      min: 1,
    });
    const pageSize = parseBoundedInteger(url.searchParams.get('pageSize'), {
      fallback: 20,
      min: 1,
      max: 50,
    });
    const status = url.searchParams.get('status') || null;
    const startDate = url.searchParams.get('startDate') || null;
    const endDate = url.searchParams.get('endDate') || null;
    const allowedStatuses = new Set(['draft', 'submitted', 'processing', 'completed', 'failed']);

    if (status && !allowedStatuses.has(status)) {
      return handleError(res, 'Invalid request status filter', 400);
    }

    if (startDate && Number.isNaN(Date.parse(startDate))) {
      return handleError(res, 'Invalid startDate filter', 400);
    }

    if (endDate && Number.isNaN(Date.parse(endDate))) {
      return handleError(res, 'Invalid endDate filter', 400);
    }

    // Build query
    let query = supabase
      .from('public_records_requests')
      .select(
        `
        id,
        subject,
        status,
        created_at,
        updated_at,
        request_type,
        agency_id,
        florida_agencies(id, name, website)
      `,
        { count: 'exact' }
      )
      .eq('user_id', auth.user.id)
      .order('created_at', { ascending: false });

    // Apply filters
    if (status) {
      query = query.eq('status', status);
    }

    if (startDate) {
      query = query.gte('created_at', startDate);
    }

    if (endDate) {
      query = query.lte('created_at', endDate);
    }

    // Apply pagination
    const offset = (page - 1) * pageSize;
    query = query.range(offset, offset + pageSize - 1);

    const { data: requests, error, count } = await query;

    if (error) {
      return handleError(res, formatDatabaseError(error), 500);
    }

    const pagination = getPaginationMetadata(page, pageSize, count || 0);

    return sendSuccess(res, {
      requests: requests || [],
      pagination,
    });
  } catch (err) {
    return handleError(res, err);
  }
};
