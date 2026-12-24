const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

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

function mapSubscriptionStatus(status) {
  if (status === 'active' || status === 'trialing') return 'active';
  if (status === 'past_due') return 'past_due';
  if (status === 'canceled' || status === 'cancelled' || status === 'unpaid') {
    return 'cancelled';
  }
  return 'expired';
}

function mapMembershipStatus(subscriptionStatus) {
  if (subscriptionStatus === 'active') return 'active';
  if (subscriptionStatus === 'cancelled') return 'cancelled';
  return 'expired';
}

async function updateRequestStatusByPaymentIntent(paymentIntentId, status) {
  const { error } = await supabase
    .from('public_records_requests')
    .update({
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (error) {
    throw new Error(`Failed to update request status: ${error.message}`);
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

async function ensureExpectedRequestPaymentAmount(paymentIntent) {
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

async function handleRequestPaymentSucceeded(paymentIntent) {
  const paymentIntentId = paymentIntent.id;
  const requestId = paymentIntent.metadata?.requestId;

  if (!requestId) {
    return;
  }

  await ensureExpectedRequestPaymentAmount(paymentIntent);

  const { error } = await supabase
    .from('payments')
    .update({
      status: 'succeeded',
      stripe_charge_id: paymentIntent.latest_charge || null,
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (error) {
    throw new Error(`Failed to update request payment: ${error.message}`);
  }

  await updateRequestStatusByPaymentIntent(paymentIntentId, 'processing');
  console.log(`Request payment succeeded for request ${requestId}: ${paymentIntentId}`);
}

async function handleRequestPaymentFailed(paymentIntent) {
  const paymentIntentId = paymentIntent.id;
  const requestId = paymentIntent.metadata?.requestId;

  if (!requestId) {
    return;
  }

  const { error } = await supabase
    .from('payments')
    .update({
      status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (error) {
    throw new Error(`Failed to update failed request payment: ${error.message}`);
  }

  await updateRequestStatusByPaymentIntent(paymentIntentId, 'submitted');
  console.log(`Request payment failed for request ${requestId}: ${paymentIntentId}`);
}

async function handleRequestChargeRefunded(charge) {
  const paymentIntentId = charge.payment_intent;

  if (!paymentIntentId) {
    return;
  }

  const { error } = await supabase
    .from('payments')
    .update({
      status: 'refunded',
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_payment_intent_id', paymentIntentId);

  if (error) {
    throw new Error(`Failed to record refunded request payment: ${error.message}`);
  }

  await updateRequestStatusByPaymentIntent(paymentIntentId, 'submitted');
  console.log(`Request payment refunded for payment intent ${paymentIntentId}`);
}

/**
 * Handle checkout.session.completed event
 * Creates subscription record and updates profile
 */
async function handleCheckoutSessionCompleted(session) {
  const userId = session.metadata?.userId;

  if (!userId) {
    console.error('No userId in checkout session metadata');
    return;
  }

  // Retrieve the subscription details
  const subscription = await stripe.subscriptions.retrieve(
    session.subscription
  );
  const mappedStatus = mapSubscriptionStatus(subscription.status);
  const stripePriceId =
    subscription.items?.data?.[0]?.price?.id ||
    session.metadata?.stripePriceId ||
    process.env.STRIPE_PRICE_ID;

  if (!stripePriceId) {
    throw new Error('Missing Stripe price ID for subscription record');
  }

  // Insert subscription record
  const { error: insertError } = await supabase
    .from('subscriptions')
    .upsert({
      user_id: userId,
      stripe_subscription_id: subscription.id,
      stripe_price_id: stripePriceId,
      status: mappedStatus,
      current_period_start: new Date(subscription.current_period_start * 1000).toISOString(),
      current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });

  if (insertError) {
    throw new Error(`Failed to insert subscription: ${insertError.message}`);
  }

  // Update user profile with active membership
  const { error: updateError } = await supabase
    .from('profiles')
    .update({
      membership_status: mapMembershipStatus(mappedStatus),
      membership_expires_at: new Date(subscription.current_period_end * 1000).toISOString(),
      stripe_customer_id: subscription.customer,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);

  if (updateError) {
    throw new Error(`Failed to update profile: ${updateError.message}`);
  }

  console.log(`Subscription created for user ${userId}: ${subscription.id}`);
}

/**
 * Handle customer.subscription.updated event
 * Updates subscription status in Supabase
 */
async function handleSubscriptionUpdated(subscription) {
  const userId = subscription.metadata?.userId;
  let subData;

  if (!userId) {
    // Try to fetch userId from the subscriptions table
    const result = await supabase
      .from('subscriptions')
      .select('user_id')
      .eq('stripe_subscription_id', subscription.id)
      .single();

    if (result.error) {
      console.error(
        `Could not find subscription for ${subscription.id}:`,
        result.error.message
      );
      return;
    }
    subData = result.data;
  }

  const targetUserId = userId || subData?.user_id;
  const mappedStatus = mapSubscriptionStatus(subscription.status);

  // Update subscription record
  const { error: updateError } = await supabase
    .from('subscriptions')
    .update({
      status: mappedStatus,
      stripe_price_id:
        subscription.items?.data?.[0]?.price?.id || process.env.STRIPE_PRICE_ID,
      current_period_start: new Date(subscription.current_period_start * 1000).toISOString(),
      current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', subscription.id);

  if (updateError) {
    throw new Error(`Failed to update subscription: ${updateError.message}`);
  }

  // Update profile status based on subscription status
  const membershipStatus = mapMembershipStatus(mappedStatus);
  const { error: profileError } = await supabase
    .from('profiles')
    .update({
      membership_status: membershipStatus,
      membership_expires_at: new Date(subscription.current_period_end * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetUserId);

  if (profileError) {
    throw new Error(`Failed to update profile: ${profileError.message}`);
  }

  console.log(
    `Subscription updated for user ${targetUserId}: status=${subscription.status}`
  );
}

/**
 * Handle customer.subscription.deleted event
 * Marks subscription as cancelled and updates profile
 */
async function handleSubscriptionDeleted(subscription) {
  const userId = subscription.metadata?.userId;
  let subData;

  if (!userId) {
    // Try to fetch userId from the subscriptions table
    const result = await supabase
      .from('subscriptions')
      .select('user_id')
      .eq('stripe_subscription_id', subscription.id)
      .single();

    if (result.error) {
      console.error(
        `Could not find subscription for ${subscription.id}:`,
        result.error.message
      );
      return;
    }
    subData = result.data;
  }

  const targetUserId = userId || subData?.user_id;

  // Update subscription record with cancelled status
  const { error: updateError } = await supabase
    .from('subscriptions')
    .update({
      status: 'cancelled',
      cancel_at_period_end: true,
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', subscription.id);

  if (updateError) {
    throw new Error(`Failed to update subscription: ${updateError.message}`);
  }

  // Update profile to free membership
  const { error: profileError } = await supabase
    .from('profiles')
    .update({
      membership_status: 'cancelled',
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetUserId);

  if (profileError) {
    throw new Error(`Failed to update profile: ${profileError.message}`);
  }

  console.log(`Subscription cancelled for user ${targetUserId}: ${subscription.id}`);
}

/**
 * Handle invoice.payment_succeeded event
 * Logs successful payment
 */
async function handlePaymentSucceeded(invoice) {
  // Find the subscription for this invoice
  const { data: subData, error: subError } = await supabase
    .from('subscriptions')
    .select('user_id, id')
    .eq('stripe_subscription_id', invoice.subscription)
    .single();

  if (subError) {
    console.error(
      `Could not find subscription for invoice ${invoice.id}:`,
      subError.message
    );
    return;
  }

  // Insert payment record
  const paymentIntentId =
    typeof invoice.payment_intent === 'string'
      ? invoice.payment_intent
      : invoice.payment_intent?.id;

  if (!paymentIntentId) {
    console.warn(`Invoice ${invoice.id} has no payment_intent; skipping payment insert`);
    return;
  }

  const { error: insertError } = await supabase
    .from('payments')
    .upsert({
      user_id: subData.user_id,
      payment_type: 'membership',
      amount: invoice.amount_paid / 100, // Convert cents to dollars
      platform_fee: 0,
      stripe_payment_intent_id: paymentIntentId,
      stripe_charge_id: typeof invoice.charge === 'string' ? invoice.charge : null,
      status: 'succeeded',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'stripe_payment_intent_id' });

  if (insertError) {
    throw new Error(`Failed to insert payment record: ${insertError.message}`);
  }

  console.log(
    `Payment recorded for user ${subData.user_id}: ${invoice.id} ($${(invoice.amount_paid / 100).toFixed(2)})`
  );
}

/**
 * Handle invoice.payment_failed event
 * Updates subscription status to past_due
 */
async function handlePaymentFailed(invoice) {
  // Find the subscription for this invoice
  const { data: subData, error: subError } = await supabase
    .from('subscriptions')
    .select('user_id')
    .eq('stripe_subscription_id', invoice.subscription)
    .single();

  if (subError) {
    console.error(
      `Could not find subscription for invoice ${invoice.id}:`,
      subError.message
    );
    return;
  }

  // Update subscription status to past_due
  const { error: updateError } = await supabase
    .from('subscriptions')
    .update({
      status: 'past_due',
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', invoice.subscription);

  if (updateError) {
    throw new Error(`Failed to update subscription: ${updateError.message}`);
  }

  // Update profile to reflect payment issue
  const { error: profileError } = await supabase
    .from('profiles')
    .update({
      membership_status: 'expired',
      updated_at: new Date().toISOString(),
    })
    .eq('id', subData.user_id);

  if (profileError) {
    throw new Error(`Failed to update profile: ${profileError.message}`);
  }

  console.log(
    `Payment failed for user ${subData.user_id}: ${invoice.id} ($${(invoice.amount_due / 100).toFixed(2)})`
  );

  const paymentIntentId =
    typeof invoice.payment_intent === 'string'
      ? invoice.payment_intent
      : invoice.payment_intent?.id;

  if (paymentIntentId) {
    const { error: paymentError } = await supabase
      .from('payments')
      .update({
        status: 'failed',
        updated_at: new Date().toISOString(),
      })
      .eq('stripe_payment_intent_id', paymentIntentId);

    if (paymentError) {
      throw new Error(`Failed to update payment: ${paymentError.message}`);
    }
  }
}

/**
 * POST /api/webhook-stripe
 * Handles Stripe webhook events
 * Verifies webhook signature and processes subscription events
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

  const sig = req.headers['stripe-signature'];
  let event;

  try {
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error('Webhook signature verification failed:', error.message);
    return res.status(400).json({
      error: `Webhook Error: ${error.message}`,
    });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        await handleCheckoutSessionCompleted(session);
        break;
      }

      case 'customer.subscription.updated': {
        const subscription = event.data.object;
        await handleSubscriptionUpdated(subscription);
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object;
        await handleSubscriptionDeleted(subscription);
        break;
      }

      case 'invoice.payment_succeeded': {
        const invoice = event.data.object;
        await handlePaymentSucceeded(invoice);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object;
        await handlePaymentFailed(invoice);
        break;
      }

      case 'payment_intent.succeeded': {
        const paymentIntent = event.data.object;
        await handleRequestPaymentSucceeded(paymentIntent);
        break;
      }

      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object;
        await handleRequestPaymentFailed(paymentIntent);
        break;
      }

      case 'charge.refunded': {
        const charge = event.data.object;
        await handleRequestChargeRefunded(charge);
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Webhook processing error:', error);
    return res.status(500).json({
      error: 'Webhook processing failed',
      message: error.message,
    });
  }
};

module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: false,
  },
};
