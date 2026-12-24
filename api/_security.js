const APP_URL = process.env.APP_URL || process.env.DOMAIN || 'https://myworkbids.com';

const DEFAULT_CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS';
const DEFAULT_CORS_HEADERS = 'Content-Type, Authorization, Accept, stripe-signature';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function getAppOrigin() {
  try {
    return new URL(APP_URL).origin;
  } catch (error) {
    return 'https://myworkbids.com';
  }
}

function applySecurityHeaders(res) {
  Object.entries(SECURITY_HEADERS).forEach(([key, value]) => {
    res.setHeader(key, value);
  });
}

function applyApiHeaders(req, res, options = {}) {
  const {
    methods = DEFAULT_CORS_METHODS,
    headers = DEFAULT_CORS_HEADERS,
    credentials = true,
  } = options;

  applySecurityHeaders(res);
  res.setHeader('Access-Control-Allow-Origin', getAppOrigin());
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', headers);
  res.setHeader('Vary', 'Origin');

  if (credentials) {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
}

function handleOptions(req, res, options = {}) {
  applyApiHeaders(req, res, options);
  return res.status(200).end();
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'] || req.headers['X-Forwarded-For'];
  const realIp = req.headers['x-real-ip'] || req.headers['X-Real-Ip'];

  let ip = null;

  if (Array.isArray(forwarded) && forwarded.length > 0) {
    ip = forwarded[0];
  } else if (typeof forwarded === 'string' && forwarded.trim()) {
    ip = forwarded.split(',')[0].trim();
  } else if (typeof realIp === 'string' && realIp.trim()) {
    ip = realIp.trim();
  } else if (req.socket?.remoteAddress) {
    ip = req.socket.remoteAddress;
  }

  if (!ip) {
    return null;
  }

  if (ip === '::1') {
    return '127.0.0.1';
  }

  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function parseBoundedInteger(value, { fallback, min = 1, max }) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  const lowerBounded = Math.max(min, parsed);
  return Number.isFinite(max) ? Math.min(max, lowerBounded) : lowerBounded;
}

function parseUsageCount(value, fieldName = 'requests_used') {
  if (value === null || value === undefined || value === '') {
    throw new Error(`Invalid ${fieldName} value`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid ${fieldName} value`);
  }

  return parsed;
}

function sumAnonymousUsage(rows) {
  return (rows || []).reduce(
    (total, row) => total + parseUsageCount(row?.requests_used),
    0
  );
}

function sanitizeProfile(profile) {
  if (!profile) {
    return profile;
  }

  const { stripe_customer_id, ...safeProfile } = profile;
  return safeProfile;
}

module.exports = {
  APP_URL,
  getAppOrigin,
  applySecurityHeaders,
  applyApiHeaders,
  handleOptions,
  getClientIp,
  parseBoundedInteger,
  parseUsageCount,
  sumAnonymousUsage,
  sanitizeProfile,
};
