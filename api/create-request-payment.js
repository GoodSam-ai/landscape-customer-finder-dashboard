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

function estimateAgencyFeeCents(feeSchedule) {
  const standardCopy = Number(feeSchedule?.standard_copy || 0);
  const searchTime = Number(feeSchedule?.search_time || 0);
  const processing = Number(feeSchedule?.processing || 0);

  return Math.max(
    2500,
    Math.round((standardCopy * 100 * 100) + (searchTime * 100) + (processing * 100))
  );
}

/**
 * POST /api/create-request-payment
 * Creates a Stripe PaymentIntent for a public records request
 *
 * Request body:
 * - userId: UUID of the user making the request
 * - requestId: UUID of the public records request
 * - agencyId: UUID of the Florida agency
 * - agencyFee: Fee in cents (e.g., 2500 for $25.00)
 *
 * Platform takes 10% as application fee
 * Remaining 90% goes to agency's Stripe Connect account
 */
module.exports = async (req, res) => {
  applyApiHeaders(req, res, {
    methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
    headers:
      'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
  });

  if (req.method === 'OPTIONS') {
    return handleOptions(req, res, {
      methods: 'GET, OPTIONS, PATCH, DELETE, POST, PUT',
      headers:
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      error: 'Method not allowed. Use POST requests.',
    });
  }

  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({
        error: 'Authentication required',
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { userId, requestId, agencyId, agencyFee } = body;

    // Validate inputs
    if (!requestId || !agencyId) {
      return res.status(400).json({
        error: 'Missing or invalid required fields',
      });
    }

    if (userId && userId !== user.id) {
      return res.status(403).json({
        error: 'Cannot create payment for another user',
      });
    }

    // Fetch agency to get Stripe Connect account ID
    const { data: agency, error: agencyError } = await supabase
      .from('florida_agencies')
      .select('id, stripe_connect_account_id, name, fee_schedule')
      .eq('id', agencyId)
      .single();

    if (agencyError || !agency) {
      return res.status(404).json({
        error: 'Agency not found',
      });
    }

    if (!agency.stripe_connect_account_id) {
      return res.status(400).json({
        error: 'Agency has not completed Stripe Connect onboarding',
      });
    }

    // Fetch user email for payment
    const { data: profile, error: userError } = await supabase
      .from('profiles')
      .select('email')
      .eq('id', user.id)
      .single();

    if (userError || !profile) {
      return res.status(404).json({
        error: 'User not found',
      });
    }

    const { data: request, error: requestError } = await supabase
      .from('public_records_requests')
      .select('id, user_id, agency_id, status, stripe_payment_intent_id')
      .eq('id', requestId)
      .eq('user_id', user.id)
      .single();

    if (requestError || !request) {
      return res.status(404).json({
        error: 'Request not found',
      });
    }

    if (request.agency_id !== agencyId) {
      return res.status(400).json({
        error: 'Agency does not match request',
      });
    }

    if (!['draft', 'submitted'].includes(request.status)) {
      return res.status(400).json({
        error: `Cannot create payment for request in status ${request.status}`,
      });
    }

    if (request.stripe_payment_intent_id) {
      const { data: existingPayment } = await supabase
        .from('payments')
        .select('status')
        .eq('stripe_payment_intent_id', request.stripe_payment_intent_id)
        .maybeSingle();

      if (!existingPayment || ['pending', 'succeeded'].includes(existingPayment.status)) {
        return res.status(409).json({
          error: 'A payment is already attached to this request',
        });
      }
    }

    // Calculate fees
    const agencyFeeCents = estimateAgencyFeeCents(agency.fee_schedule);
    const platformFee = Math.round(agencyFeeCents * 0.1); // 10% platform fee
    const totalCharge = agencyFeeCents + platformFee;

    // Create PaymentIntent with Stripe Connect destination
    const paymentIntent = await stripe.paymentIntents.create({
      amount: totalCharge,
      currency: 'usd',
      payment_method_types: ['card'],
      metadata: {
        requestId,
        userId: user.id,
        agencyId,
        agencyName: agency.name,
        expectedAmountCents: String(totalCharge),
      },
      // Transfer 90% of agency fee to agency's Stripe Connect account
      transfer_data: {
        destination: agency.stripe_connect_account_id,
      },
      // Platform fee (10%) stays with WorkBids Pro
      application_fee_amount: platformFee,
      receipt_email: profile.email || user.email,
    });

    const agencyFeeUsd = agencyFeeCents / 100;
    const platformFeeUsd = platformFee / 100;
    const totalChargeUsd = totalCharge / 100;

    // Update public_records_requests table with payment info
    const { error: updateError } = await supabase
      .from('public_records_requests')
      .update({
        stripe_payment_intent_id: paymentIntent.id,
        agency_fee: agencyFeeUsd,
        platform_fee: platformFeeUsd,
        total_charged: totalChargeUsd,
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId);

    if (updateError) {
      // Attempt to cancel the payment intent if DB update fails
      await stripe.paymentIntents.cancel(paymentIntent.id);
      return res.status(500).json({
        error: 'Failed to record payment in database',
      });
    }

    const { error: paymentError } = await supabase
      .from('payments')
      .upsert(
        {
          user_id: user.id,
          request_id: requestId,
          payment_type: 'request_fee',
          amount: totalChargeUsd,
          platform_fee: platformFeeUsd,
          stripe_payment_intent_id: paymentIntent.id,
          status: 'pending',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'stripe_payment_intent_id' }
      );

    if (paymentError) {
      await stripe.paymentIntents.cancel(paymentIntent.id);
      return res.status(500).json({
        error: 'Failed to create payment record',
      });
    }

    return res.status(200).json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      totalCharge,
      agencyFee: agencyFeeCents,
      platformFee,
    });
  } catch (error) {
    console.error('Error creating payment intent:', error);
    return res.status(500).json({
      error: error.message,
    });
  }
};
