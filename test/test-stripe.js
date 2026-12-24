const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  createMockRequest,
  createMockResponse,
  createSupabaseMock,
  requireFreshApi,
  withEnv,
  withMockedModules,
} = require('./api-handler-test-utils');

const root = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

const checkout = read('api/create-checkout-session.js');
const payment = read('api/create-request-payment.js');
const billing = read('api/manage-subscription.js');
const confirmPayment = read('api/confirm-request-payment.js');

assert.match(checkout, /Authentication required/);
assert.match(checkout, /candidateUrl\.origin !== appOrigin/);
assert.match(checkout, /metadata:\s*{\s*userId: user\.id/s);

assert.match(payment, /Authentication required/);
assert.match(payment, /estimateAgencyFeeCents/);
assert.match(payment, /expectedAmountCents/);
assert.doesNotMatch(payment, /Access-Control-Allow-Origin', '\*'/);

assert.match(billing, /Authentication required/);
assert.match(confirmPayment, /Payment amount does not match request total/);

async function runStripeHandlerChecks() {
  await withEnv(
    {
      APP_URL: 'https://myworkbids.test',
      SUPABASE_URL: 'https://supabase.test',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      STRIPE_SECRET_KEY: 'sk_test_secret',
      STRIPE_PRICE_ID: 'price_123',
    },
    async () => {
      await withMockedModules(
        {
          stripe: function Stripe() {
            return {
              checkout: {
                sessions: {
                  create: async () => {
                    throw new Error('Stripe checkout should not be called');
                  },
                },
              },
            };
          },
          '@supabase/supabase-js': {
            createClient: createSupabaseMock().createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/create-checkout-session.js');
          const res = createMockResponse();

          await handler(createMockRequest({ method: 'GET' }), res);

          assert.equal(res.statusCode, 405);
          assert.match(res.body.error, /POST/);
        }
      );

      const unauthCalls = [];
      const unauthSupabase = createSupabaseMock({ calls: unauthCalls });
      await withMockedModules(
        {
          stripe: function Stripe() {
            return {
              checkout: {
                sessions: {
                  create: async () => {
                    throw new Error('Stripe checkout should not be called without auth');
                  },
                },
              },
            };
          },
          '@supabase/supabase-js': {
            createClient: unauthSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/create-checkout-session.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              body: { userId: 'user_123', email: 'user@example.test' },
            }),
            res
          );

          assert.equal(res.statusCode, 401);
          assert.equal(res.body.error, 'Authentication required');
          assert.equal(
            unauthCalls.some((call) => call.type === 'auth.getUser'),
            false,
            'auth lookup should not run without a bearer token'
          );
        }
      );

      const paymentCalls = [];
      const stripePaymentIntents = {
        createdWith: null,
        async create(payload) {
          this.createdWith = payload;
          return { id: 'pi_123', client_secret: 'pi_secret_123' };
        },
        async cancel() {
          throw new Error('payment intent should not be cancelled on success');
        },
      };
      const paymentSupabase = createSupabaseMock({
        calls: paymentCalls,
        authUser: { id: 'user_123', email: 'auth@example.test' },
        handlers: {
          'florida_agencies:single': () => ({
            data: {
              id: 'agency_123',
              name: 'Test Agency',
              stripe_connect_account_id: 'acct_123',
              fee_schedule: {
                standard_copy: 0,
                search_time: 0,
                processing: 0,
              },
            },
            error: null,
          }),
          'profiles:single': () => ({
            data: { email: 'profile@example.test' },
            error: null,
          }),
          'public_records_requests:single': () => ({
            data: {
              id: 'request_123',
              user_id: 'user_123',
              agency_id: 'agency_123',
              status: 'submitted',
              stripe_payment_intent_id: null,
            },
            error: null,
          }),
          'public_records_requests:update': () => ({ error: null }),
          'payments:upsert': () => ({ error: null }),
        },
      });

      await withMockedModules(
        {
          stripe: function Stripe() {
            return { paymentIntents: stripePaymentIntents };
          },
          '@supabase/supabase-js': {
            createClient: paymentSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/create-request-payment.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              headers: {
                host: 'localhost:3000',
                authorization: 'Bearer valid-token',
              },
              body: {
                userId: 'user_123',
                requestId: 'request_123',
                agencyId: 'agency_123',
                agencyFee: 999999,
              },
            }),
            res
          );

          assert.equal(res.statusCode, 200);
          assert.equal(res.body.totalCharge, 2750);
          assert.equal(res.body.agencyFee, 2500);
          assert.equal(res.body.platformFee, 250);
          assert.equal(stripePaymentIntents.createdWith.amount, 2750);
          assert.equal(
            stripePaymentIntents.createdWith.metadata.expectedAmountCents,
            '2750'
          );
          assert.equal(
            stripePaymentIntents.createdWith.transfer_data.destination,
            'acct_123'
          );
        }
      );

      const confirmCalls = [];
      const confirmSupabase = createSupabaseMock({
        calls: confirmCalls,
        authUser: { id: 'user_123', email: 'auth@example.test' },
        handlers: {
          'public_records_requests:single': () => ({
            data: {
              id: 'request_123',
              total_charged: 11,
            },
            error: null,
          }),
          'payments:update': () => {
            throw new Error('payment should not update after amount mismatch');
          },
          'public_records_requests:update': () => {
            throw new Error('request should not update after amount mismatch');
          },
        },
      });

      await withMockedModules(
        {
          stripe: function Stripe() {
            return {
              paymentIntents: {
                retrieve: async () => ({
                  id: 'pi_123',
                  status: 'succeeded',
                  amount_received: 1000,
                  metadata: {
                    userId: 'user_123',
                    requestId: 'request_123',
                  },
                }),
              },
            };
          },
          '@supabase/supabase-js': {
            createClient: confirmSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/confirm-request-payment.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              headers: {
                host: 'localhost:3000',
                authorization: 'Bearer valid-token',
              },
              body: {
                paymentIntentId: 'pi_123',
                requestId: 'request_123',
              },
            }),
            res
          );

          assert.equal(res.statusCode, 400);
          assert.equal(res.body.error, 'Payment amount does not match request total');
          assert.equal(
            confirmCalls.some(
              (call) => call.type === 'update' && call.table === 'payments'
            ),
            false,
            'payment status must not update after amount mismatch'
          );
        }
      );
    }
  );
}

runStripeHandlerChecks()
  .then(() => {
    console.log('stripe security checks passed');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
