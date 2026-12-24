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
 * PUT /api/update-profile
 * Update authenticated user profile
 * Requires authentication
 */
module.exports = async (req, res) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return handleOptions(req, res);
  }

  if (req.method !== 'PUT') {
    return handleError(res, 'Method not allowed', 405);
  }

  try {
    const auth = await authenticateRequest(req);
    if (!auth) {
      return handleError(res, 'Authentication required', 401);
    }

    const body = await parseRequestBody(req);

    // Validate input
    const schema = {
      fields: {
        fullName: { type: 'string', minLength: 2, maxLength: 100 },
        phone: { type: 'string', minLength: 10, maxLength: 20 },
      },
    };

    const validation = validateInput(body, schema);
    if (!validation.valid) {
      return handleError(res, validation.errors.join('; '), 400);
    }

    const supabase = createSupabaseAdmin();

    // Build update object (only include provided fields)
    const updateData = {};
    if (body.fullName) updateData.full_name = body.fullName;
    if (body.phone) updateData.phone = body.phone;

    if (Object.keys(updateData).length === 0) {
      return handleError(res, 'No fields to update', 400);
    }

    const { data: updated, error } = await supabase
      .from('profiles')
      .update(updateData)
      .eq('id', auth.user.id)
      .select()
      .single();

    if (error) {
      return handleError(res, formatDatabaseError(error), 500);
    }

    return sendSuccess(res, {
      profile: sanitizeProfile(updated),
      message: 'Profile updated successfully',
    });
  } catch (err) {
    return handleError(res, err);
  }
};
