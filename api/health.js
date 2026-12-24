const { applyApiHeaders, handleOptions } = require('./_security');

const REQUIRED_ENV_VARS = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_PRICE_ID',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CONNECT_WEBHOOK_SECRET',
];

function getEnvironmentChecks() {
  return REQUIRED_ENV_VARS.reduce((checks, name) => {
    checks[name] = Boolean(process.env[name]);
    return checks;
  }, {});
}

module.exports = async (req, res) => {
  applyApiHeaders(req, res, {
    methods: 'GET, HEAD, OPTIONS',
    headers: 'Content-Type, Accept',
    credentials: false,
  });

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res, {
      methods: 'GET, HEAD, OPTIONS',
      headers: 'Content-Type, Accept',
      credentials: false,
    });
  }

  if (req.method === 'HEAD') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed. Use GET requests.',
    });
  }

  return res.status(200).json({
    success: true,
    data: {
      service: 'myworkbids-api',
      status: 'ok',
      timestamp: new Date().toISOString(),
      checks: getEnvironmentChecks(),
    },
  });
};
