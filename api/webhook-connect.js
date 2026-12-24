const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) {
    return req.rawBody;
  }

  if (typeof req.rawBody === 'string') {
    return Buffer.from(req.rawBody);
  }

  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }

  if (typeof req.body === 'string') {
    return Buffer.from(req.body);
  }

  if (req.body && typeof req.body === 'object' && !req.readable) {
    throw new Error('Parsed request body received; raw body unavailable for signature verification');
  }

  const chunks = [];

  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  return Buffer.concat(chunks);
}

async function updateRequestStatus(paymentIntentId, status) {
  const { error } = await supabase
    .from('public_records_requests')
    .update({
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (error) {
    console.error('Error updating request status:', error);
  }
}

async function getRequestPaymentRecord(paymentIntentId, requestId) {
  let query = supabase
    .from('public_records_requests')
    .select('id, total_charged')
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (requestId) {
    query = query.eq('id', requestId);
  }

  const { data, error } = await query.maybeSingle();
  if (error) {
    throw new Error(`Failed to load request payment record: ${error.message}`);
  }

  return data || null;
}

async function ensureExpectedAmount(paymentIntent) {
  const requestId = paymentIntent.metadata?.requestId;
  if (!requestId) {
    return;
  }

  const requestRecord = await getRequestPaymentRecord(paymentIntent.id, requestId);
  if (!requestRecord) {
    throw new Error(`Request payment record not found for ${paymentIntent.id}`);
  }

  const expectedAmountCents = Math.round(Number(requestRecord.total_charged || 0) * 100);
  const actualAmountCents = Number(paymentIntent.amount_received || paymentIntent.amount || 0);

  if (!expectedAmountCents || actualAmountCents !== expectedAmountCents) {
    throw new Error(
      `Payment amount mismatch for ${paymentIntent.id}: expected ${expectedAmountCents}, got ${actualAmountCents}`
    );
  }
}

/**
 * POST /api/webhook-connect
 * Handles Stripe Connect webhook events
 *
 * Processes:
 * - payment_intent.succeeded
 * - payment_intent.payment_failed
 * - charge.refunded
 * - transfer.created
 */
const handler = async (req, res) => {
  applyApiHeaders(req, res, {
    methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
    headers:
      'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, stripe-signature',
  });

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res, {
      methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
      headers:
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, stripe-signature',
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      error: 'Method not allowed. Use POST requests.',
    });
  }

  try {
    const signature = req.headers['stripe-signature'];
    const body = await readRawBody(req);

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        body,
        signature,
        process.env.STRIPE_CONNECT_WEBHOOK_SECRET
      );
    } catch (error) {
      console.error('Webhook signature verification failed:', error.message);
      return res.status(400).json({
        error: 'Invalid signature',
      });
    }

    const { type, data } = event;
    const { object } = data;

    switch (type) {
      case 'payment_intent.succeeded': {
        const { id: paymentIntentId, metadata } = object;
        const { requestId } = metadata;

        await ensureExpectedAmount(object);

        const { error } = await supabase
          .from('payments')
          .update({
            status: 'succeeded',
            stripe_charge_id: object.latest_charge || null,
            updated_at: new Date().toISOString(),
          })
          .eq('stripe_payment_intent_id', paymentIntentId);

        if (error) {
          console.error('Error updating request after payment:', error);
        }

        await updateRequestStatus(paymentIntentId, 'processing');
        console.log(`Payment succeeded for request ${requestId}`);
        break;
      }

      case 'payment_intent.payment_failed': {
        const { id: paymentIntentId, metadata, last_payment_error } = object;
        const { requestId } = metadata;

        const { error } = await supabase
          .from('payments')
          .update({
            status: 'failed',
            updated_at: new Date().toISOString(),
          })
          .eq('stripe_payment_intent_id', paymentIntentId);

        if (error) {
          console.error('Error updating request after payment failure:', error);
        }

        if (last_payment_error?.message) {
          console.error('Payment failed:', last_payment_error.message);
        }

        await updateRequestStatus(paymentIntentId, 'submitted');
        console.log(`Payment failed for request ${requestId}`);
        break;
      }

      case 'charge.refunded': {
        const { payment_intent: paymentIntentId, amount_refunded } = object;

        if (paymentIntentId) {
          const { error } = await supabase
            .from('payments')
            .update({
              status: 'refunded',
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_payment_intent_id', paymentIntentId);

          if (error) {
            console.error('Error recording refund:', error);
          }

          await updateRequestStatus(paymentIntentId, 'submitted');
          console.log(`Charge refunded for payment intent ${paymentIntentId}`);
        }
        break;
      }

      case 'transfer.created': {
        const { id: transferId, destination_payment: destinationPaymentId } = object;
        console.log(`Transfer created: ${transferId} to destination payment ${destinationPaymentId}`);
        // Optional: Log or track agency payments
        break;
      }

      default:
        console.log(`Unhandled event type: ${type}`);
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Webhook error:', error);
    return res.status(500).json({
      error: error.message,
    });
  }
};

module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: false,
  },
};
