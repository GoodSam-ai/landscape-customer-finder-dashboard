const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

const platformWebhook = read('api/webhook-stripe.js');
const connectWebhook = read('api/webhook-connect.js');

assert.match(platformWebhook, /constructEvent/);
assert.match(platformWebhook, /bodyParser:\s*false/);
assert.match(platformWebhook, /ensureExpectedRequestPaymentAmount/);
assert.match(platformWebhook, /payment_intent\.succeeded/);
assert.match(platformWebhook, /charge\.refunded/);

assert.match(connectWebhook, /constructEvent/);
assert.match(connectWebhook, /bodyParser:\s*false/);
assert.match(connectWebhook, /ensureExpectedAmount/);
assert.match(connectWebhook, /payment_intent\.succeeded/);

console.log('webhook checks passed');
