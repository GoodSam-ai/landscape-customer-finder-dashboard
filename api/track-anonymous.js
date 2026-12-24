const { createClient } = require('@supabase/supabase-js');
const {
  getClientIp,
  handleOptions,
  parseUsageCount,
  sumAnonymousUsage,
} = require('./_security');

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

function validateInput(data, schema) {
  const errors = [];

  if (schema.required) {
    for (const field of schema.required) {
      if (data[field] === undefined || data[field] === null || data[field] === '') {
        errors.push(`Missing required field: ${field}`);
      }
    }
  }

  if (schema.fields) {
    for (const [field, fieldSchema] of Object.entries(schema.fields)) {
      if (data[field] !== undefined && data[field] !== null) {
        if (fieldSchema.type && typeof data[field] !== fieldSchema.type) {
          errors.push(
            `Field ${field} must be of type ${fieldSchema.type}, got ${typeof data[field]}`
          );
        }

        if (fieldSchema.minLength && data[field].length < fieldSchema.minLength) {
          errors.push(
            `Field ${field} must be at least ${fieldSchema.minLength} characters`
          );
        }

        if (fieldSchema.maxLength && data[field].length > fieldSchema.maxLength) {
          errors.push(
            `Field ${field} must be at most ${fieldSchema.maxLength} characters`
          );
        }

        if (fieldSchema.enum && !fieldSchema.enum.includes(data[field])) {
          errors.push(
            `Field ${field} must be one of: ${fieldSchema.enum.join(', ')}`
          );
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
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

async function parseRequestBody(req) {
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return {};
    }

    if (req.body instanceof Buffer) {
      return JSON.parse(req.body.toString('utf-8'));
    }

    if (typeof req.body === 'string') {
      return JSON.parse(req.body);
    }

    return req.body || {};
  } catch (err) {
    console.error('Error parsing request body:', err);
    return {};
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
 * POST /api/track-anonymous
 * Create or update anonymous request tracking by fingerprint
 */
module.exports = async (req, res) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return handleOptions(req, res);
  }

  if (req.method !== 'POST') {
    return handleError(res, 'Method not allowed', 405);
  }

  try {
    const body = await parseRequestBody(req);

    const { fingerprint } = body;

    if (!validateFingerprint(fingerprint)) {
      return handleError(res, 'Invalid fingerprint', 400);
    }

    const supabase = createSupabaseAdmin();
    const clientIp = getClientIp(req);
    if (!clientIp) {
      return handleError(res, 'Unable to determine client IP', 400);
    }

    const limit = 5;

    // Check if record exists
    const { data: existing } = await supabase
      .from('anonymous_requests')
      .select('requests_used, ip_address')
      .eq('fingerprint', fingerprint)
      .maybeSingle();

    if (existing?.ip_address && existing.ip_address !== clientIp) {
      return handleError(res, 'Fingerprint does not match this anonymous session', 403);
    }

    const ipRows = await getAnonymousUsageRows(supabase, clientIp);
    const requestsUsedByIp = sumAnonymousUsage(ipRows);

    if (existing) {
      if (requestsUsedByIp >= limit) {
        return handleError(res, 'Anonymous free request limit reached', 429);
      }

      // Update existing
      const newCount = parseUsageCount(existing.requests_used) + 1;
      const { error: updateError } = await supabase
        .from('anonymous_requests')
        .update({
          requests_used: newCount,
          ip_address: existing.ip_address || clientIp,
        })
        .eq('fingerprint', fingerprint);

      if (updateError) {
        throw new Error(`Failed to update anonymous usage: ${updateError.message}`);
      }

      return sendSuccess(res, {
        requestsUsed: Math.min(limit, requestsUsedByIp + 1),
        requestsRemaining: Math.max(0, limit - (requestsUsedByIp + 1)),
      });
    } else {
      if (requestsUsedByIp >= limit) {
        return handleError(res, 'Anonymous free request limit reached', 429);
      }

      // Create new
      const { error: insertError } = await supabase.from('anonymous_requests').insert([
        {
          fingerprint,
          ip_address: clientIp,
          requests_used: 1,
          created_at: new Date().toISOString(),
        },
      ]);

      if (insertError) {
        throw new Error(`Failed to create anonymous usage: ${insertError.message}`);
      }

      return sendSuccess(res, {
        requestsUsed: requestsUsedByIp + 1,
        requestsRemaining: Math.max(0, limit - (requestsUsedByIp + 1)),
      });
    }
  } catch (err) {
    return handleError(res, err);
  }
};
