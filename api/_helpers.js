// api-helpers.js - Helper utilities for WorkBids Pro API routes
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Standard CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.APP_URL || process.env.DOMAIN || 'https://myworkbids.com',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * Creates a Supabase admin client using service role key
 * @returns {Object} Supabase client instance
 */
function createSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase environment variables');
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Extracts and validates JWT from Authorization header
 * @param {Object} req - Vercel request object
 * @returns {Object} { user: {id, email}, token } or null if invalid
 */
async function authenticateRequest(req) {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }

    const token = authHeader.substring(7); // Remove "Bearer " prefix

    // Verify token with Supabase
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

/**
 * Validates input data against a schema
 * @param {Object} data - Input data to validate
 * @param {Object} schema - Validation schema with required and optional fields
 * @returns {Object} { valid: bool, errors: [] }
 */
function validateInput(data, schema) {
  const errors = [];

  // Check required fields
  if (schema.required) {
    for (const field of schema.required) {
      if (data[field] === undefined || data[field] === null || data[field] === '') {
        errors.push(`Missing required field: ${field}`);
      }
    }
  }

  // Validate field types if specified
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

/**
 * Standard error response handler
 * @param {Object} res - Vercel response object
 * @param {Error|string} error - Error to handle
 * @param {number} statusCode - HTTP status code (default 500)
 */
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

/**
 * Standard success response handler
 * @param {Object} res - Vercel response object
 * @param {Object} data - Response data
 * @param {number} statusCode - HTTP status code (default 200)
 */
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
 * Parse JSON body from request safely
 * @param {Object} req - Vercel request object
 * @returns {Object} Parsed JSON or empty object
 */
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

/**
 * Generate pagination metadata
 * @param {number} page - Current page (1-indexed)
 * @param {number} pageSize - Items per page
 * @param {number} totalCount - Total items
 * @returns {Object} Pagination metadata
 */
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

/**
 * Format database error messages for API responses
 * @param {Object} error - Database error
 * @returns {string} Formatted error message
 */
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

/**
 * Verify fingerprint validity (basic check)
 * @param {string} fingerprint - Fingerprint string
 * @returns {boolean} True if valid
 */
function validateFingerprint(fingerprint) {
  if (!fingerprint || typeof fingerprint !== 'string') {
    return false;
  }
  // Fingerprint should be alphanumeric, hyphens, underscores, 32-64 chars
  return /^[a-zA-Z0-9_-]{32,64}$/.test(fingerprint);
}

/**
 * Check if request requires authentication
 * @param {string} method - HTTP method
 * @param {string} path - Request path
 * @returns {boolean} True if auth required
 */
function requiresAuth(method, path) {
  const publicEndpoints = [
    { path: '/api/requests/submit', methods: ['POST'] },
    { path: '/api/agencies', methods: ['GET'] },
    { path: '/api/usage', methods: ['GET'] },
    { path: '/api/anonymous-track', methods: ['POST'] },
  ];

  return !publicEndpoints.some((endpoint) => {
    const pathMatches = path === endpoint.path || path.startsWith(endpoint.path + '/');
    return pathMatches && endpoint.methods.includes(method);
  });
}

module.exports = {
  corsHeaders,
  createSupabaseAdmin,
  authenticateRequest,
  validateInput,
  handleError,
  sendSuccess,
  parseRequestBody,
  getPaginationMetadata,
  formatDatabaseError,
  validateFingerprint,
  requiresAuth,
};
