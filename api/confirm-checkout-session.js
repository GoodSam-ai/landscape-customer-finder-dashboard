const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { applyApiHeaders, handleOptions } = require('./_security');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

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
    const sessionId = body?.sessionId;

    if (!sessionId) {
      return res.status(400).json({ error: 'Missing sessionId' });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription'],
    });

    if (session.mode !== 'subscription') {
      return res.status(400).json({ error: 'Checkout session is not a subscription' });
    }

    if (session.metadata?.userId && session.metadata.userId !== user.id) {
      return res.status(403).json({ error: 'Checkout session does not belong to this user' });
    }

    if (session.payment_status !== 'paid') {
      return res.status(400).json({
        error: 'Checkout session is not paid',
        status: session.payment_status,
      });
    }

    const subscription =
      typeof session.subscription === 'string'
        ? await stripe.subscriptions.retrieve(session.subscription)
        : session.subscription;

    if (!subscription?.id) {
      return res.status(400).json({ error: 'Subscription missing from checkout session' });
    }

    const mappedStatus = mapSubscriptionStatus(subscription.status);
    const stripePriceId =
      subscription.items?.data?.[0]?.price?.id ||
      session.metadata?.stripePriceId ||
      process.env.STRIPE_PRICE_ID;

    const { error: subError } = await supabase
      .from('subscriptions')
      .upsert(
        {
          user_id: user.id,
          stripe_subscription_id: subscription.id,
          stripe_price_id: stripePriceId,
          status: mappedStatus,
          current_period_start: new Date(subscription.current_period_start * 1000).toISOString(),
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
          cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );

    if (subError) {
      throw new Error(`Failed to upsert subscription: ${subError.message}`);
    }

    const { error: profileError } = await supabase
      .from('profiles')
      .update({
        membership_status: mapMembershipStatus(mappedStatus),
        membership_expires_at: new Date(subscription.current_period_end * 1000).toISOString(),
        stripe_customer_id: session.customer,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);

    if (profileError) {
      throw new Error(`Failed to update profile: ${profileError.message}`);
    }

    if (session.invoice) {
      const invoice = await stripe.invoices.retrieve(session.invoice);
      const paymentIntentId =
        typeof invoice.payment_intent === 'string'
          ? invoice.payment_intent
          : invoice.payment_intent?.id;

      if (paymentIntentId) {
        const { error: paymentError } = await supabase
          .from('payments')
          .upsert(
            {
              user_id: user.id,
              payment_type: 'membership',
              amount: invoice.amount_paid / 100,
              platform_fee: 0,
              stripe_payment_intent_id: paymentIntentId,
              stripe_charge_id: typeof invoice.charge === 'string' ? invoice.charge : null,
              status: 'succeeded',
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'stripe_payment_intent_id' }
          );

        if (paymentError) {
          throw new Error(`Failed to upsert membership payment: ${paymentError.message}`);
        }
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        membershipStatus: mapMembershipStatus(mappedStatus),
        subscriptionId: subscription.id,
      },
    });
  } catch (error) {
    console.error('Confirm checkout session error:', error);
    return res.status(500).json({
      error: 'Failed to confirm checkout session',
      message: error.message,
    });
  }
};
