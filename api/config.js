const { applyApiHeaders, handleOptions } = require('./_security');

module.exports = async (req, res) => {
  applyApiHeaders(req, res, {
    methods: 'GET, OPTIONS',
    headers: 'Content-Type, Accept',
  });

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res, {
      methods: 'GET, OPTIONS',
      headers: 'Content-Type, Accept',
    });
  }

  if (req.method !== 'GET') {
    res.status(405).json({
      error: 'Method not allowed. Use GET requests.',
    });
    return;
  }

  res.status(200).json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    appUrl: process.env.APP_URL || process.env.DOMAIN || 'https://myworkbids.com',
  });
};
