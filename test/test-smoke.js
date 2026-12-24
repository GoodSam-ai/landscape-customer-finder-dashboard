const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  assertNoSecretValues,
  clearApiRequireCache,
  createMockRequest,
  createMockResponse,
  requireFreshApi,
  withEnv,
} = require('./api-handler-test-utils');

const root = path.resolve(__dirname, '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function fileExists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function getRequiredMatch(source, pattern, message) {
  const match = source.match(pattern);
  assert.ok(match, message);
  return match[1];
}

function parseJsonLdBlocks(html, label) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length > 0, `${label} should include JSON-LD`);
  return blocks.map((block) => JSON.parse(block[1]));
}

function getSitemapLocs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

function blogFileToPublicUrl(fileName) {
  if (fileName === 'index.html') {
    return 'https://myworkbids.com/blog/';
  }

  return `https://myworkbids.com/blog/${fileName.replace(/\.html$/, '')}`;
}

const packageJson = readJson('package.json');
const vercelConfig = readJson('vercel.json');
const healthHandler = require('../api/health');

assert.ok(fileExists('.env.example'), '.env.example should exist');
assert.ok(fileExists('app.html'), 'app.html should exist');
assert.ok(fileExists('blog/index.html'), 'blog index should exist');
assert.ok(fileExists('blog/styles.css'), 'blog stylesheet should exist');
assert.ok(fileExists('robots.txt'), 'robots.txt should exist');
assert.ok(fileExists('sitemap-blog.xml'), 'blog sitemap should exist');
assert.ok(fileExists('scripts/local-dev-server.js'), 'local dev server should exist');
assert.ok(fileExists('api/config.js'), 'api/config.js should exist');
assert.ok(fileExists('api/health.js'), 'api/health.js should exist');
assert.ok(fileExists('api/_security.js'), 'api/_security.js should exist');

assert.ok(!packageJson.scripts.dev.includes('node server.js'), 'dev script should not reference missing server.js');
assert.ok(!packageJson.scripts.start.includes('node server.js'), 'start script should not reference missing server.js');
assert.ok(!packageJson.scripts.dev.includes('vercel dev'), 'dev script should not recursively call vercel dev');
assert.ok(packageJson.scripts.dev.includes('scripts/local-dev-server.js'), 'dev script should run local dev server');
assert.ok(packageJson.scripts['test:smoke'], 'test:smoke script should exist');

const routeDestinations = new Set(vercelConfig.routes.map((route) => route.dest).filter(Boolean));
[
  '/api/create-checkout-session.js',
  '/api/confirm-checkout-session.js',
  '/api/health.js',
  '/api/create-request-payment.js',
  '/api/confirm-request-payment.js',
  '/api/webhook-stripe.js',
  '/api/webhook-connect.js',
  '/api/get-profile.js',
  '/api/get-usage.js',
  '/api/track-anonymous.js',
  '/blog/index.html',
  '/blog/styles.css',
  '/blog/$1.html',
  '/robots.txt',
  '/sitemap-blog.xml',
].forEach((destination) => {
  assert.ok(routeDestinations.has(destination), `Missing Vercel route for ${destination}`);
});

const catchAllRouteIndex = vercelConfig.routes.findIndex((route) => route.src === '/(.*)');
const cleanBlogRouteIndex = vercelConfig.routes.findIndex((route) => route.src === '/blog/([^/.]+)/?');
const robotsRouteIndex = vercelConfig.routes.findIndex((route) => route.src === '/robots.txt');
const sitemapRouteIndex = vercelConfig.routes.findIndex((route) => route.src === '/sitemap.xml');
assert.ok(cleanBlogRouteIndex > -1, 'clean blog route should exist');
assert.ok(robotsRouteIndex > -1, 'robots route should exist');
assert.ok(sitemapRouteIndex > -1, 'root sitemap route should exist');
assert.ok(
  cleanBlogRouteIndex < catchAllRouteIndex,
  'clean blog route should appear before the app catch-all route'
);
assert.ok(
  sitemapRouteIndex < catchAllRouteIndex,
  'root sitemap route should appear before the app catch-all route'
);
assert.ok(
  robotsRouteIndex < catchAllRouteIndex,
  'robots route should appear before the app catch-all route'
);
assert.equal(vercelConfig.routes[cleanBlogRouteIndex].dest, '/blog/$1.html');
assert.equal(vercelConfig.routes[robotsRouteIndex].dest, '/robots.txt');
assert.equal(vercelConfig.routes[sitemapRouteIndex].dest, '/sitemap-blog.xml');

const blogIndex = read('blog/index.html');
const localDevServer = read('scripts/local-dev-server.js');
const robotsTxt = read('robots.txt');
assert.match(blogIndex, /<link rel="canonical" href="https:\/\/myworkbids\.com\/blog\/">/);
assert.match(blogIndex, /application\/ld\+json/);
assert.match(blogIndex, /href="\/blog\/how-to-bid-on-construction-jobs"/);
assert.match(robotsTxt, /^User-agent: \*/m);
assert.match(robotsTxt, /^Allow: \/$/m);
assert.match(robotsTxt, /^Sitemap: https:\/\/myworkbids\.com\/sitemap\.xml$/m);
assert.match(robotsTxt, /^Sitemap: https:\/\/myworkbids\.com\/sitemap-blog\.xml$/m);
assert.match(localDevServer, /'\.txt': 'text\/plain; charset=utf-8'/);
assert.match(localDevServer, /pathname === '\/robots\.txt'/);
assert.match(localDevServer, /pathname === '\/sitemap\.xml'/);

const appHtml = read('app.html');
assert.match(appHtml, /id="localTestUserBtn"/);
assert.match(appHtml, /test@myworkbids\.local/);
assert.match(appHtml, /handleLocalTestApiRequest/);
assert.match(appHtml, /navigateToSection\('dashboard'\)/);
assert.match(appHtml, /navigateToSection\('estimator'\)/);
assert.match(appHtml, /function applyRouteAction\(\)/);
const appCanonical = getRequiredMatch(
  appHtml,
  /<link rel="canonical" href="([^"]+)"/,
  'app.html should include a canonical URL'
);
assert.equal(appCanonical, 'https://myworkbids.com/');
assert.match(appHtml, /href="\/blog\/"/, 'app.html should link to the public blog index');
const appJsonLd = parseJsonLdBlocks(appHtml, 'app.html');
assert.ok(
  appJsonLd.some((schema) => schema['@type'] === 'SoftwareApplication' && schema.url === appCanonical),
  'app.html SoftwareApplication JSON-LD should use the canonical URL'
);

const sitemapXml = read('sitemap-blog.xml');
const sitemapLocs = getSitemapLocs(sitemapXml);
const blogHtmlFiles = fs
  .readdirSync(path.join(root, 'blog'))
  .filter((fileName) => fileName.endsWith('.html'))
  .sort();
const expectedBlogUrls = blogHtmlFiles.map(blogFileToPublicUrl).sort();

assert.deepEqual(
  [...sitemapLocs].sort(),
  expectedBlogUrls,
  'blog sitemap URLs should match the actual blog HTML files'
);
assert.ok(
  sitemapLocs.every((loc) => !loc.endsWith('.html')),
  'blog sitemap should only publish clean URLs'
);

for (const fileName of blogHtmlFiles) {
  const relativePath = `blog/${fileName}`;
  const html = read(relativePath);
  const header = getRequiredMatch(
    html,
    /(<header class="site-header">[\s\S]*?<\/header>)/,
    `${relativePath} should include a site header`
  );
  const publicUrl = blogFileToPublicUrl(fileName);
  const canonical = getRequiredMatch(
    html,
    /<link rel="canonical" href="([^"]+)"/,
    `${relativePath} should include a canonical URL`
  );
  const ogUrl = getRequiredMatch(
    html,
    /<meta property="og:url" content="([^"]+)"/,
    `${relativePath} should include an Open Graph URL`
  );
  const description = getRequiredMatch(
    html,
    /<meta name="description" content="([^"]+)"/,
    `${relativePath} should include a meta description`
  );
  const schemas = parseJsonLdBlocks(html, relativePath);

  assert.equal(canonical, publicUrl, `${relativePath} canonical should match its clean public route`);
  assert.equal(ogUrl, canonical, `${relativePath} Open Graph URL should match the canonical URL`);
  assert.ok(description.length >= 80, `${relativePath} meta description should be descriptive`);
  ['WorkBids Pro', 'Dashboard', 'Estimator', 'Guides', 'Sign In', 'Start Free'].forEach((label) => {
    assert.ok(header.includes(label), `${relativePath} header should include ${label}`);
  });
  assert.match(header, /href="\/#dashboard"/, `${relativePath} Dashboard link should target the app dashboard`);
  assert.match(header, /href="\/#estimator"/, `${relativePath} Estimator link should target the app estimator`);
  assert.match(header, /href="\/#signin"/, `${relativePath} Sign In link should target the app sign-in modal`);
  assert.match(header, /href="\/#signup"/, `${relativePath} Start Free link should target the app sign-up modal`);
  assert.doesNotMatch(header, /href="\/features"|href="\/pricing"|Start bidding smarter|>Blog</);

  if (fileName === 'index.html') {
    const blogSchema = schemas.find((schema) => schema['@type'] === 'Blog');
    assert.ok(blogSchema, 'blog/index.html should include Blog JSON-LD');
    assert.equal(blogSchema.url, canonical);
    assert.deepEqual(
      blogSchema.blogPost.map((post) => post.url).sort(),
      expectedBlogUrls.filter((url) => url !== 'https://myworkbids.com/blog/').sort(),
      'blog index JSON-LD should list every published blog post'
    );
  } else {
    const postSchema = schemas.find((schema) => schema['@type'] === 'BlogPosting');
    assert.ok(postSchema, `${relativePath} should include BlogPosting JSON-LD`);
    assert.equal(postSchema.mainEntityOfPage['@id'], canonical);
    assert.equal(postSchema.publisher.url, 'https://myworkbids.com');
    assert.equal(typeof postSchema.dateModified, 'string');
  }
}

async function runRouteChecks() {
  const res = createMockResponse();

  await healthHandler(
    { method: 'GET', headers: { host: 'localhost:3000' } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.service, 'myworkbids-api');
  assert.equal(res.body.data.status, 'ok');
  assert.equal(typeof res.body.data.timestamp, 'string');
  assert.deepEqual(Object.keys(res.body.data.checks).sort(), [
    'STRIPE_CONNECT_WEBHOOK_SECRET',
    'STRIPE_PRICE_ID',
    'STRIPE_PUBLISHABLE_KEY',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_URL',
  ]);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['Access-Control-Allow-Methods'], 'GET, HEAD, OPTIONS');

  const postRes = createMockResponse();
  await healthHandler(
    { method: 'POST', headers: { host: 'localhost:3000' } },
    postRes
  );

  assert.equal(postRes.statusCode, 405);
  assert.equal(postRes.body.success, false);
}

async function runConfigAndHealthSafetyChecks() {
  await withEnv(
    {
      APP_URL: 'https://myworkbids.test',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'anon-public-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_public',
      STRIPE_SECRET_KEY: 'sk_test_secret',
      STRIPE_WEBHOOK_SECRET: 'whsec_secret',
      STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect_secret',
      STRIPE_PRICE_ID: 'price_secretish',
    },
    async () => {
      const configHandler = requireFreshApi('api/config.js');
      const configRes = createMockResponse();

      await configHandler(
        createMockRequest({ method: 'GET', url: '/api/config' }),
        configRes
      );

      assert.equal(configRes.statusCode, 200);
      assert.equal(configRes.body.supabaseUrl, 'https://project.supabase.co');
      assert.equal(configRes.body.supabaseAnonKey, 'anon-public-key');
      assert.equal(configRes.body.stripePublishableKey, 'pk_test_public');
      assert.equal(configRes.body.appUrl, 'https://myworkbids.test');
      assert.equal(configRes.body.SUPABASE_SERVICE_ROLE_KEY, undefined);
      assert.equal(configRes.body.STRIPE_SECRET_KEY, undefined);
      assertNoSecretValues(configRes.body, [
        'service-role-secret',
        'sk_test_secret',
        'whsec_secret',
        'whsec_connect_secret',
      ]);

      const health = requireFreshApi('api/health.js');
      const healthRes = createMockResponse();

      await health(
        createMockRequest({ method: 'GET', url: '/api/health' }),
        healthRes
      );

      assert.equal(healthRes.statusCode, 200);
      assert.deepEqual(Object.values(healthRes.body.data.checks), [
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
      ]);
      assertNoSecretValues(healthRes.body, [
        'service-role-secret',
        'sk_test_secret',
        'whsec_secret',
        'whsec_connect_secret',
      ]);

      const configPostRes = createMockResponse();
      await configHandler(
        createMockRequest({ method: 'POST', url: '/api/config' }),
        configPostRes
      );

      assert.equal(configPostRes.statusCode, 405);
      assert.match(configPostRes.body.error, /GET/);
    }
  );

  clearApiRequireCache(['api/config.js', 'api/health.js', 'api/_security.js']);
}

runRouteChecks()
  .then(runConfigAndHealthSafetyChecks)
  .then(() => {
    console.log('smoke checks passed');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
