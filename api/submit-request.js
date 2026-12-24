const { createClient } = require('@supabase/supabase-js');
const { getClientIp, handleOptions } = require('./_security');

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

async function sendEmailNotification(request, isAnonymous) {
  try {
    console.log('Email notification:', {
      requestId: request.id,
      agencyId: request.agency_id,
      subject: request.subject,
      isAnonymous,
    });
  } catch (err) {
    console.error('Failed to send email notification:', err);
  }
}

function buildRequestDescription(body) {
  const parts = [];
  const baseDescription = body.description || body.requestDescription;

  if (baseDescription) parts.push(baseDescription.trim());
  if (body.requestType) parts.push(`Requested category: ${body.requestType}`);
  if (body.projectReference) parts.push(`Project reference: ${body.projectReference}`);
  if (body.dateRange) parts.push(`Date range: ${body.dateRange}`);
  if (body.specificDocuments) parts.push(`Specific documents: ${body.specificDocuments}`);

  return parts.join('\n\n').trim();
}

function mapRequestType(value) {
  return value === 'expedited' ? 'expedited' : 'standard';
}

function estimateAgencyFee(feeSchedule) {
  const standardCopy = Number(feeSchedule?.standard_copy || 0);
  const searchTime = Number(feeSchedule?.search_time || 0);
  const processing = Number(feeSchedule?.processing || 0);
  return Math.max(
    2500,
    Math.round((standardCopy * 100 * 100) + (searchTime * 100) + (processing * 100))
  );
}

/**
 * POST /api/submit-request
 * Submit a public records request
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
    const requestDescription = buildRequestDescription(body);
    const requestSubject =
      body.subject ||
      body.projectReference ||
      (body.requestType ? `Public records request: ${body.requestType}` : 'Public records request');

    // Validate input
    const schema = {
      required: ['agencyId'],
      fields: {
        agencyId: { type: 'string' },
        subject: { type: 'string', minLength: 5, maxLength: 500 },
        description: { type: 'string', minLength: 10, maxLength: 5000 },
        requestDescription: { type: 'string', minLength: 10, maxLength: 5000 },
        requestType: { type: 'string' },
        dateRange: { type: 'string' },
        specificDocuments: { type: 'string' },
        projectReference: { type: 'string', maxLength: 500 },
      },
    };

    const validation = validateInput(body, schema);
    if (!validation.valid) {
      return handleError(res, validation.errors.join('; '), 400);
    }

    if (requestSubject.length < 5) {
      return handleError(res, 'Request subject must be at least 5 characters', 400);
    }

    if (requestDescription.length < 10) {
      return handleError(res, 'Request description must be at least 10 characters', 400);
    }

    const supabase = createSupabaseAdmin();
    let userId = body.userId || null;
    let fingerprint = body.fingerprint || null;
    let isAnonymous = !userId;
    const clientIp = isAnonymous ? getClientIp(req) : null;

    // If authenticated, get user ID from token
    if (!isAnonymous) {
      const auth = await authenticateRequest(req);
      if (!auth) {
        return handleError(res, 'Invalid authentication token', 401);
      }
      userId = auth.user.id;
    }

    // Validate fingerprint for anonymous requests
    if (isAnonymous && !validateFingerprint(fingerprint)) {
      return handleError(res, 'Invalid fingerprint for anonymous request', 400);
    }

    if (isAnonymous && !clientIp) {
      return handleError(res, 'Unable to determine client IP', 400);
    }

    // Check usage limits
    let canSubmitFree = true;
    let requiresPayment = false;
    let estimatedFee = 0;
    let profileData = null;

    if (isAnonymous) {
      // Check anonymous request usage
      const { data: anonData } = await supabase
        .from('anonymous_requests')
        .select('requests_used, ip_address')
        .eq('fingerprint', fingerprint)
        .maybeSingle();

      if (anonData?.ip_address && anonData.ip_address !== clientIp) {
        return handleError(res, 'Fingerprint does not match this anonymous session', 403);
      }

      const ipRows = await getAnonymousUsageRows(supabase, clientIp);
      const totalUsedByIp = ipRows.reduce(
        (total, row) => total + Number(row.requests_used || 0),
        0
      );

      const freeLimit = 5;
      if (totalUsedByIp >= freeLimit) {
        canSubmitFree = false;
      }
    } else {
      // Check user's free requests remaining
      const { data } = await supabase
        .from('profiles')
        .select('free_requests_used, membership_status, total_requests')
        .eq('id', userId)
        .single();

      profileData = data;

      if (profileData) {
        const freeLimit = 5;
        const hasMembership = profileData.membership_status === 'active';
        canSubmitFree = hasMembership || profileData.free_requests_used < freeLimit;

        if (!canSubmitFree && profileData.membership_status === 'free') {
          // Get estimated fee from agency
          const { data: agencyData } = await supabase
            .from('florida_agencies')
            .select('fee_schedule')
            .eq('id', body.agencyId)
            .single();

          if (agencyData) {
            estimatedFee = estimateAgencyFee(agencyData.fee_schedule);
            requiresPayment = true;
          }
        }
      }
    }

    if (isAnonymous && !canSubmitFree) {
      return handleError(res, 'Anonymous free request limit reached. Create an account to continue.', 403);
    }

    // Create the request record
    const requestData = {
      user_id: userId,
      anonymous_fingerprint: isAnonymous ? fingerprint : null,
      agency_id: body.agencyId,
      subject: requestSubject,
      description: requestDescription,
      request_type: mapRequestType(body.requestType),
      status: requiresPayment ? 'draft' : 'submitted',
      submitted_at: requiresPayment ? null : new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data: newRequest, error: insertError } = await supabase
      .from('public_records_requests')
      .insert([requestData])
      .select()
      .single();

    if (insertError) {
      console.error('Insert error:', insertError);
      return handleError(res, 'Failed to create request', 500);
    }

    // If payment required, return the request so the client can continue to payment
    if (requiresPayment) {
      if (!isAnonymous && profileData) {
        await supabase
          .from('profiles')
          .update({
            total_requests: (profileData.total_requests || 0) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId);
      }

      return sendSuccess(
        res,
        {
          requiresPayment: true,
          requestId: newRequest.id,
          estimatedFee,
          message: 'Payment required to submit this request.',
        },
        200
      );
    }

    // Decrement free requests if applicable
    if (!isAnonymous && profileData) {
      const nextFreeRequestsUsed =
        profileData.membership_status === 'active'
          ? profileData.free_requests_used
          : Math.min(5, profileData.free_requests_used + 1);

      await supabase
        .from('profiles')
        .update({
          free_requests_used: nextFreeRequestsUsed,
          total_requests: (profileData.total_requests || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);
    }

    // Increment anonymous request count
    if (isAnonymous) {
      const { data: existing } = await supabase
        .from('anonymous_requests')
        .select('requests_used, ip_address')
        .eq('fingerprint', fingerprint)
        .maybeSingle();

      if (existing) {
        if (existing.ip_address && existing.ip_address !== clientIp) {
          return handleError(res, 'Fingerprint does not match this anonymous session', 403);
        }

        await supabase
          .from('anonymous_requests')
          .update({
            requests_used: existing.requests_used + 1,
            ip_address: existing.ip_address || clientIp,
          })
          .eq('fingerprint', fingerprint);
      } else {
        await supabase.from('anonymous_requests').insert([
          {
            fingerprint,
            ip_address: clientIp,
            requests_used: 1,
            created_at: new Date().toISOString(),
          },
        ]);
      }
    }

    // Send email notification
    await sendEmailNotification(newRequest, isAnonymous);

    return sendSuccess(
      res,
      {
        success: true,
        requestId: newRequest.id,
        message: 'Request submitted successfully',
      },
      201
    );
  } catch (err) {
    return handleError(res, err);
  }
};
