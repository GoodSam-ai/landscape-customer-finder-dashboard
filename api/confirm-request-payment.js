const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function authenticateRequest(req) {
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.substring(7);
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }

  return data.user;
}

module.exports = async (req, res) => {
  applyApiHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const paymentIntentId = body?.paymentIntentId;
    const requestId = body?.requestId;

    if (!paymentIntentId || !requestId) {
      return res.status(400).json({ error: 'Missing paymentIntentId or requestId' });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (paymentIntent.metadata?.userId && paymentIntent.metadata.userId !== user.id) {
      return res.status(403).json({ error: 'Payment does not belong to this user' });
    }

    if (paymentIntent.metadata?.requestId && paymentIntent.metadata.requestId !== requestId) {
      return res.status(400).json({ error: 'Payment does not match this request' });
    }

    if (paymentIntent.status !== 'succeeded') {
      return res.status(400).json({
        error: 'Payment is not succeeded',
        status: paymentIntent.status,
      });
    }

    const { data: requestRecord, error: requestLookupError } = await supabase
      .from('public_records_requests')
      .select('id, total_charged')
      .eq('id', requestId)
      .eq('user_id', user.id)
      .eq('stripe_payment_intent_id', paymentIntentId)
      .single();

    if (requestLookupError || !requestRecord) {
      return res.status(404).json({ error: 'Request payment record not found' });
    }

    const expectedAmountCents = Math.round(Number(requestRecord.total_charged || 0) * 100);
    const actualAmountCents = Number(paymentIntent.amount_received || paymentIntent.amount || 0);

    if (!expectedAmountCents || actualAmountCents !== expectedAmountCents) {
      return res.status(400).json({
        error: 'Payment amount does not match request total',
      });
    }

    const { error: paymentError } = await supabase
      .from('payments')
      .update({
        status: 'succeeded',
        stripe_charge_id:
          typeof paymentIntent.latest_charge === 'string'
            ? paymentIntent.latest_charge
            : paymentIntent.latest_charge?.id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('stripe_payment_intent_id', paymentIntentId)
      .eq('user_id', user.id);

    if (paymentError) {
      throw new Error(`Failed to update payment: ${paymentError.message}`);
    }

    const { error: requestError } = await supabase
      .from('public_records_requests')
      .update({
        status: 'processing',
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestRecord.id);

    if (requestError) {
      throw new Error(`Failed to update request: ${requestError.message}`);
    }

    return res.status(200).json({
      success: true,
      data: {
        paymentIntentId,
        requestId,
        status: 'processing',
      },
    });
  } catch (error) {
    console.error('Confirm request payment error:', error);
    return res.status(500).json({
      error: 'Failed to confirm request payment',
      message: error.message,
    });
  }
};
