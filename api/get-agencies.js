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
 * GET /api/get-agencies
 * List all active Florida agencies with optional search
 * Public endpoint - no authentication required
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
    const supabase = createSupabaseAdmin();

    // Parse query parameters
    const url = new URL(req.url, `http://${req.headers.host}`);
    const page = parseBoundedInteger(url.searchParams.get('page'), {
      fallback: 1,
      min: 1,
    });
    const pageSize = parseBoundedInteger(url.searchParams.get('pageSize'), {
      fallback: 50,
      min: 1,
      max: 100,
    });
    const search = (url.searchParams.get('search') || '').trim();

    if (search.length > 80) {
      return handleError(res, 'Search query must be 80 characters or fewer', 400);
    }

    // Build query
    let query = supabase
      .from('florida_agencies')
      .select(
        `
        id,
        name,
        short_name,
        department,
        website,
        phone,
        email,
        mailing_address,
        fee_schedule,
        is_active
      `,
        { count: 'exact' }
      )
      .eq('is_active', true)
      .order('name', { ascending: true });

    // Apply search filter if provided
    if (search) {
      query = query.ilike('name', `%${search}%`);
    }

    // Apply pagination
    const offset = (page - 1) * pageSize;
    query = query.range(offset, offset + pageSize - 1);

    const { data: agencies, error, count } = await query;

    if (error) {
      return handleError(res, formatDatabaseError(error), 500);
    }

    const pagination = getPaginationMetadata(page, pageSize, count || 0);

    const normalizedAgencies = (agencies || []).map((agency) => ({
      ...agency,
      address: agency.mailing_address,
      feeSchedule: agency.fee_schedule,
    }));

    return sendSuccess(res, {
      agencies: normalizedAgencies,
      pagination,
    });
  } catch (err) {
    if (err.message === 'Missing Supabase environment variables') {
      return handleError(res, 'Agency service is not configured', 503);
    }
    return handleError(res, err);
  }
};
