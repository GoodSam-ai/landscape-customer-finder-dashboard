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

const schema = read('supabase/schema.sql');
const submitRequest = read('api/submit-request.js');
const getUsage = read('api/get-usage.js');
const trackAnonymous = read('api/track-anonymous.js');
const getProfile = read('api/get-profile.js');

assert.match(schema, /CREATE TABLE IF NOT EXISTS profiles/i);
assert.match(schema, /CREATE TABLE IF NOT EXISTS anonymous_requests/i);
assert.match(schema, /ip_address INET/i);
assert.match(schema, /CREATE TABLE IF NOT EXISTS public_records_requests/i);

assert.match(submitRequest, /getClientIp/);
assert.match(submitRequest, /ip_address/);
assert.match(submitRequest, /Anonymous free request limit reached/);
assert.match(getUsage, /Fingerprint does not match this anonymous session/);
assert.match(trackAnonymous, /Anonymous free request limit reached/);
assert.doesNotMatch(getProfile, /stripe_customer_id,/);

async function runSupabaseHandlerChecks() {
  await withEnv(
    {
      APP_URL: 'https://myworkbids.test',
      SUPABASE_URL: 'https://supabase.test',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    },
    async () => {
      const profileCalls = [];
      const profileSupabase = createSupabaseMock({ calls: profileCalls });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: profileSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/get-profile.js');
          const res = createMockResponse();

          await handler(createMockRequest({ method: 'GET' }), res);

          assert.equal(res.statusCode, 401);
          assert.equal(res.body.error, 'Authentication required');
          assert.equal(
            profileCalls.some((call) => call.type === 'createClient'),
            false,
            'profile route should reject missing auth before constructing Supabase'
          );
        }
      );

      const usageCalls = [];
      const usageSupabase = createSupabaseMock({ calls: usageCalls });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: usageSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/get-usage.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'GET',
              url: '/api/get-usage',
              headers: { host: 'localhost:3000' },
            }),
            res
          );

          assert.equal(res.statusCode, 401);
          assert.equal(res.body.error, 'Authentication or fingerprint required');
          assert.equal(
            usageCalls.some((call) => call.type === 'from'),
            false,
            'usage route should not query data without auth or fingerprint'
          );
        }
      );

      const invalidUsageFingerprintCalls = [];
      const invalidUsageFingerprintSupabase = createSupabaseMock({
        calls: invalidUsageFingerprintCalls,
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: invalidUsageFingerprintSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/get-usage.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'GET',
              url: '/api/get-usage?fingerprint=bad',
              headers: { host: 'localhost:3000' },
            }),
            res
          );

          assert.equal(res.statusCode, 400);
          assert.equal(res.body.error, 'Invalid fingerprint');
          assert.equal(
            invalidUsageFingerprintCalls.some((call) => call.type === 'createClient'),
            false,
            'usage route should reject malformed fingerprints before constructing Supabase'
          );
        }
      );

      const fingerprint = 'abc1234567890abc1234567890abc12345';
      const trackCalls = [];
      const trackSupabase = createSupabaseMock({
        calls: trackCalls,
        handlers: {
          'anonymous_requests:maybeSingle': () => ({
            data: {
              requests_used: 1,
              ip_address: '203.0.113.99',
            },
            error: null,
          }),
        },
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: trackSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/track-anonymous.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              body: { fingerprint },
              headers: {
                host: 'localhost:3000',
                'x-forwarded-for': '198.51.100.10',
              },
            }),
            res
          );

          assert.equal(res.statusCode, 403);
          assert.equal(res.body.error, 'Fingerprint does not match this anonymous session');
          assert.equal(
            trackCalls.some((call) => ['insert', 'update'].includes(call.type)),
            false,
            'anonymous guard should reject IP mismatches before mutating usage'
          );
        }
      );

      const malformedUsageCalls = [];
      const malformedUsageSupabase = createSupabaseMock({
        calls: malformedUsageCalls,
        handlers: {
          'anonymous_requests:maybeSingle': () => ({
            data: {
              requests_used: 1,
              ip_address: '198.51.100.10',
            },
            error: null,
          }),
          'anonymous_requests:then': () => ({
            data: [
              {
                fingerprint,
                ip_address: '198.51.100.10',
                requests_used: 'not-a-number',
              },
            ],
            error: null,
          }),
        },
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: malformedUsageSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/get-usage.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'GET',
              url: `/api/get-usage?fingerprint=${fingerprint}`,
              headers: {
                host: 'localhost:3000',
                'x-forwarded-for': '198.51.100.10',
              },
            }),
            res
          );

          assert.equal(res.statusCode, 500);
          assert.equal(res.body.error, 'Invalid requests_used value');
        }
      );

      const failedTrackWriteCalls = [];
      const failedTrackWriteSupabase = createSupabaseMock({
        calls: failedTrackWriteCalls,
        handlers: {
          'anonymous_requests:maybeSingle': () => ({
            data: {
              requests_used: 1,
              ip_address: '198.51.100.10',
            },
            error: null,
          }),
          'anonymous_requests:select:then': () => ({
            data: [
              {
                fingerprint,
                ip_address: '198.51.100.10',
                requests_used: 1,
              },
            ],
            error: null,
          }),
          'anonymous_requests:update:then': () => ({
            data: null,
            error: { message: 'database unavailable' },
          }),
        },
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: failedTrackWriteSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/track-anonymous.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              body: { fingerprint },
              headers: {
                host: 'localhost:3000',
                'x-forwarded-for': '198.51.100.10',
              },
            }),
            res
          );

          assert.equal(res.statusCode, 500);
          assert.equal(
            res.body.error,
            'Failed to update anonymous usage: database unavailable'
          );
        }
      );

      const submitCalls = [];
      const submitSupabase = createSupabaseMock({
        calls: submitCalls,
        handlers: {
          'anonymous_requests:maybeSingle': () => ({
            data: {
              requests_used: 1,
              ip_address: '203.0.113.99',
            },
            error: null,
          }),
        },
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: submitSupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/submit-request.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'POST',
              body: {
                agencyId: 'agency_123',
                subject: 'Road repair records',
                description: 'Please provide road repair records for the project.',
                fingerprint,
              },
              headers: {
                host: 'localhost:3000',
                'x-forwarded-for': '198.51.100.10',
              },
            }),
            res
          );

          assert.equal(res.statusCode, 403);
          assert.equal(res.body.error, 'Fingerprint does not match this anonymous session');
          assert.equal(
            submitCalls.some(
              (call) => call.type === 'insert' && call.table === 'public_records_requests'
            ),
            false,
            'submit route should not create anonymous requests after IP mismatch'
          );
        }
      );

      const agencyCalls = [];
      const agencySupabase = createSupabaseMock({
        calls: agencyCalls,
        handlers: {
          'florida_agencies:then': () => ({
            data: [],
            error: null,
            count: 0,
          }),
        },
      });

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: agencySupabase.createClient,
          },
        },
        async () => {
          const handler = requireFreshApi('api/get-agencies.js');
          const res = createMockResponse();

          await handler(
            createMockRequest({
              method: 'GET',
              url: '/api/get-agencies?page=abc&pageSize=999',
            }),
            res
          );

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            agencyCalls.find((call) => call.type === 'range'),
            { type: 'range', table: 'florida_agencies', from: 0, to: 99 }
          );
        }
      );

      await withMockedModules(
        {
          '@supabase/supabase-js': {
            createClient: createSupabaseMock({
              authUser: { id: 'user_123', email: 'auth@example.test' },
            }).createClient,
          },
        },
        async () => {
          const invalidAgencySearch = requireFreshApi('api/get-agencies.js');
          const invalidAgencyRes = createMockResponse();
          await invalidAgencySearch(
            createMockRequest({
              method: 'GET',
              url: `/api/get-agencies?search=${'x'.repeat(81)}`,
            }),
            invalidAgencyRes
          );

          assert.equal(invalidAgencyRes.statusCode, 400);
          assert.equal(invalidAgencyRes.body.error, 'Search query must be 80 characters or fewer');

          const invalidRequestFilter = requireFreshApi('api/get-requests.js');
          const invalidRequestRes = createMockResponse();
          await invalidRequestFilter(
            createMockRequest({
              method: 'GET',
              url: '/api/get-requests?status=archived',
              headers: {
                host: 'localhost:3000',
                authorization: 'Bearer valid-token',
              },
            }),
            invalidRequestRes
          );

          assert.equal(invalidRequestRes.statusCode, 400);
          assert.equal(invalidRequestRes.body.error, 'Invalid request status filter');
        }
      );
    }
  );
}

runSupabaseHandlerChecks()
  .then(() => {
    console.log('supabase contract checks passed');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
