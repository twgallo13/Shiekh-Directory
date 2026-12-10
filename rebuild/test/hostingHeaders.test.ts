import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// Same call superstatic (the Hosting emulator) makes: minimatch(path, source)
// with minimatch 3 defaults. "/" is a literal in the no-cache brace because
// minimatch does not match "/" against the extensionless extglob.
const minimatch = require('minimatch') as (target: string, pattern: string) => boolean;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

interface HeaderPair {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: HeaderPair[];
}

interface FirebaseHosting {
  ignore: string[];
  headers: HeaderRule[];
  rewrites: Array<{ source?: string; regex?: string; function?: string; destination?: string }>;
}

const NO_CACHE = 'no-cache, no-store, must-revalidate';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const config = JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8')) as { hosting: FirebaseHosting };
const headerRules = config.hosting.headers;

function rulesWith(key: string): Array<{ source: string; value: string }> {
  const found: Array<{ source: string; value: string }> = [];
  for (const rule of headerRules) {
    for (const header of rule.headers) {
      if (header.key === key) found.push({ source: rule.source, value: header.value });
    }
  }
  return found;
}

const cacheRules = rulesWith('Cache-Control');
const referrerRules = rulesWith('Referrer-Policy');

function matches(match: (target: string, pattern: string) => boolean, urlPath: string, rules: Array<{ source: string; value: string }>) {
  return rules.filter((rule) => match(urlPath, rule.source));
}

const PATHS = [
  '/',
  '/index.html',
  '/people',
  '/locations/abc',
  '/sw.js',
  '/manifest.json',
  '/assets/index-abc.js',
  '/assets/x.js',
  '/api/v1/locations',
  '/api/app/health',
  '/finish-sign-in',
  '/store-signin',
  '/verify/x',
  '/verify-action',
  '/dm-verify/x',
  '/location/x',
  '/icon-192.png',
  '/__/auth/handler',
  '/person/a.b',
  '/people/',
  '/locations/abc/',
  '/store-assets/abc123',
  '/store-assets/def456.webp',
];

describe('firebase.json hosting headers', () => {
  it('keeps the four Referrer-Policy rules and the rewrites', () => {
    assert.deepEqual(referrerRules, [
      { source: '/verify-action**', value: 'no-referrer' },
      { source: '/store-signin**', value: 'no-referrer' },
      { source: '/verify/**', value: 'no-referrer' },
      { source: '/dm-verify/**', value: 'no-referrer' },
    ]);
    const rewrites = config.hosting.rewrites;
    assert.ok(rewrites.some(r => r.source === '/api/**' && r.function === 'api'), 'missing /api/** rewrite');
    assert.ok(rewrites.some(r => r.source === '/store-assets/**' && r.function === 'api'), 'missing /store-assets/** rewrite');
    assert.ok(rewrites.some(r => r.source === '!/functions.js' && r.destination === '/index.html'), 'missing SPA rewrite');
    assert.ok(rewrites.some(r => r.regex?.includes('%2[FfEe]') && r.function === 'api'), 'missing encoded slash/dot rewrite');
    assert.ok(rewrites.some(r => r.regex?.includes('%5[Cc]') && r.function === 'api'), 'missing encoded backslash rewrite');
  });

  it('keeps the server bundle out of the Hosting upload', () => {
    // This test fails if functions.js (or the source map) is removed from
    // hosting.ignore, which would publish the Cloud Functions bundle.
    const { ignore } = config.hosting;
    assert.equal(ignore.includes('functions.js'), true);
    assert.equal(ignore.includes('functions.js.map'), true);
  });

  it('does not rewrite /functions.js to the app, and still rewrites SPA paths', () => {
    const spa = config.hosting.rewrites.find((rule) => rule.destination === '/index.html');
    assert.ok(spa?.source, 'expected an index.html rewrite');
    assert.equal(minimatch('/functions.js', spa.source), false);
    assert.equal(minimatch('/functions.js/', spa.source), false);
    // The map is ignored at upload time. It may still match this rewrite
    // (soft 404 as index.html) because a brace-negation glob is unreliable
    // on Hosting. The leak path is /functions.js.
    for (const urlPath of PATHS) {
      assert.equal(minimatch(urlPath, spa.source), true, urlPath);
    }
  });

  it('matches at most one Cache-Control rule per path on minimatch and matchesGlob', () => {
    for (const urlPath of PATHS) {
      const byMinimatch = matches(minimatch, urlPath, cacheRules);
      const byMatchesGlob = matches(matchesGlob, urlPath, cacheRules);
      assert.ok(byMinimatch.length <= 1, `minimatch ${urlPath} matched ${byMinimatch.length} Cache-Control rules`);
      assert.ok(byMatchesGlob.length <= 1, `matchesGlob ${urlPath} matched ${byMatchesGlob.length} Cache-Control rules`);
    }
  });

  it('sets no-cache on the shell, worker, manifest, and extensionless navigations', () => {
    const noCachePaths = [
      '/',
      '/index.html',
      '/sw.js',
      '/manifest.json',
      '/people',
      '/locations/abc',
      '/finish-sign-in',
      '/store-signin',
      '/verify/x',
      '/verify-action',
      '/dm-verify/x',
      '/location/x',
      '/__/auth/handler',
    ];
    for (const urlPath of noCachePaths) {
      const found = matches(minimatch, urlPath, cacheRules);
      assert.equal(found.length, 1, urlPath);
      assert.equal(found[0].value, NO_CACHE, urlPath);
    }
  });

  it('caches hashed assets as immutable and does not cache /api', () => {
    for (const urlPath of ['/assets/index-abc.js', '/assets/x.js']) {
      const found = matches(minimatch, urlPath, cacheRules);
      assert.equal(found.length, 1, urlPath);
      assert.equal(found[0].value, IMMUTABLE, urlPath);
    }
    for (const urlPath of ['/api/v1/locations', '/api/app/health', '/api', '/api/']) {
      assert.equal(matches(minimatch, urlPath, cacheRules).length, 0, urlPath);
      assert.equal(matches(matchesGlob, urlPath, cacheRules).length, 0, urlPath);
      assert.equal(matches(minimatch, urlPath, referrerRules).length, 0, urlPath);
    }
  });

  it('caches store-assets as immutable with nosniff', () => {
    const nosniffRules = rulesWith('X-Content-Type-Options');
    for (const urlPath of ['/store-assets/abc123', '/store-assets/def456.webp']) {
      const cacheFound = matches(minimatch, urlPath, cacheRules);
      assert.equal(cacheFound.length, 1, `${urlPath} cache`);
      assert.equal(cacheFound[0].value, IMMUTABLE, `${urlPath} cache value`);
      const nosniffFound = matches(minimatch, urlPath, nosniffRules);
      assert.equal(nosniffFound.length, 1, `${urlPath} nosniff`);
      assert.equal(nosniffFound[0].value, 'nosniff', `${urlPath} nosniff value`);
    }
  });

  it('keeps Referrer-Policy on the verify and store-signin paths', () => {
    assert.equal(matches(minimatch, '/store-signin', referrerRules)[0].value, 'no-referrer');
    assert.equal(matches(minimatch, '/verify-action', referrerRules)[0].value, 'no-referrer');
    assert.equal(matches(minimatch, '/verify/x', referrerRules)[0].value, 'no-referrer');
    assert.equal(matches(minimatch, '/dm-verify/x', referrerRules)[0].value, 'no-referrer');
    assert.equal(matches(minimatch, '/finish-sign-in', referrerRules).length, 0);
  });

  it('requires exactly one no-cache Cache-Control rule for / on minimatch and matchesGlob', () => {
    // minimatch 3.1.5 (superstatic, the Hosting emulator) does not match "/"
    // against "/!(*.*|api|assets)". "/" is therefore a literal alternative in
    // the same no-cache source. A second source of "/" would make one of
    // these matchers see two Cache-Control rules.
    const byMinimatch = matches(minimatch, '/', cacheRules);
    const byMatchesGlob = matches(matchesGlob, '/', cacheRules);
    assert.equal(byMinimatch.length, 1);
    assert.equal(byMatchesGlob.length, 1);
    assert.equal(byMinimatch[0].value, NO_CACHE);
    assert.equal(byMatchesGlob[0].value, NO_CACHE);
    assert.equal(byMinimatch[0].source, byMatchesGlob[0].source);
    assert.equal(minimatch('/', '**/!(*.*)'), false);
    assert.equal(matchesGlob('/', '**/!(*.*)'), true);
  });
});

const HOSTING_EMULATOR = process.env.FIREBASE_HOSTING_EMULATOR || 'http://127.0.0.1:5000';
const REQUIRE_HOSTING_EMULATOR = process.env.REQUIRE_HOSTING_EMULATOR === 'true';

async function hostingAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${HOSTING_EMULATOR}/`, { method: 'HEAD' });
    return response.status < 500;
  } catch {
    return false;
  }
}

/**
 * Hosting emulator tests for /store-assets behavior.
 *
 * These tests require the Firebase Hosting emulator to be running on port 5000.
 * By default, they skip when the emulator is unavailable.
 *
 * To run against the Hosting emulator:
 *   1. Start emulators: npm run emulators
 *   2. In another terminal: npm run test:hosting
 *      (or: REQUIRE_HOSTING_EMULATOR=true npm run test -- test/hostingHeaders.test.ts)
 *
 * When REQUIRE_HOSTING_EMULATOR=true, tests fail instead of skipping if the
 * emulator is not available. This is useful in CI when the emulator must be up.
 */
describe('Hosting emulator /store-assets behavior', async () => {
  const isAvailable = await hostingAvailable();

  if (REQUIRE_HOSTING_EMULATOR && !isAvailable) {
    it('requires hosting emulator', () => {
      assert.fail('REQUIRE_HOSTING_EMULATOR=true but Hosting emulator is not available at ' + HOSTING_EMULATOR);
    });
    return;
  }

  it('unknown /store-assets/... returns 404, not index.html', { skip: !isAvailable }, async () => {
    const unknownAssetId = 'a'.repeat(32);
    const response = await fetch(`${HOSTING_EMULATOR}/store-assets/${unknownAssetId}`);
    assert.equal(response.status, 404, 'unknown asset should return 404');
    const contentType = response.headers.get('content-type') || '';
    assert.ok(!contentType.includes('text/html'), 'should not return HTML (not a SPA fallback)');
    const body = await response.json().catch(() => null);
    assert.ok(body && typeof body === 'object', 'should return JSON error');
    assert.equal((body as { error?: { code?: string } }).error?.code, 'not_found');
  });

  /**
   * Path traversal must return 404 and never serve index.html.
   *
   * All encoded traversal patterns are caught by regex rewrites that send
   * them to the api function, which returns 404 JSON. The function middleware
   * also catches these patterns as a defense-in-depth measure.
   *
   * Blocked patterns (return 404):
   * - %2F (encoded /) - rewrite to function catches it
   * - ; (semicolon) - rewrite to function catches it
   * - %5c/%5C (encoded backslash) - rewrite to function catches it
   * - %2e (encoded dot) variants - rewrite to function catches it
   * - %2e%2e (both dots encoded) - rewrite to function catches it
   *
   * NOT blocked (HTTP normalizes before server receives the request):
   * - ../index.html - HTTP clients normalize this to /index.html
   * - ../x/../index.html - HTTP clients normalize
   * - ./../index.html - HTTP clients normalize
   * - a/../../index.html - HTTP clients normalize
   *
   * Uses curl --path-as-is because Node.js fetch may normalize some paths.
   */
  it('path traversal returns 404 and never index.html', { skip: !isAvailable }, async () => {
    const { execSync } = await import('node:child_process');

    const blockedPaths = [
      '/store-assets/..%2Findex.html',
      '/store-assets/..;/x',
      '/store-assets/..%5cindex.html',
      '/store-assets/..%5Cindex.html',
      '/store-assets/..%2e/x',
      '/store-assets/..%2E/x',
      '/store-assets/.%2e/x',
      '/store-assets/.%2E/x',
      '/store-assets/%2e%2e/index.html',
    ];

    for (const path of blockedPaths) {
      const result = execSync(
        `curl --path-as-is -s -w '\\n%{http_code}' '${HOSTING_EMULATOR}${path}'`,
        { encoding: 'utf8' }
      );
      const lines = result.trim().split('\n');
      const statusCode = parseInt(lines[lines.length - 1], 10);
      const body = lines.slice(0, -1).join('\n');

      assert.equal(statusCode, 404, `${path}: expected 404, got ${statusCode}`);

      const isIndexHtml = body.includes('<div id="root">') ||
                          body.includes('shiekh-directory') ||
                          body.includes('<link rel="icon" type="image/svg+xml"');
      assert.ok(
        !isIndexHtml,
        `${path}: should never return index.html content`
      );
    }

    const unblockablePaths = [
      '/store-assets/../index.html',
    ];

    for (const path of unblockablePaths) {
      await fetch(`${HOSTING_EMULATOR}${path}`);
    }
  });

  /**
   * Tests that real uploaded assets are served with correct headers.
   *
   * Setup requirements:
   * 1. Firebase emulators running with Hosting (5000), Functions (5001),
   *    Firestore (8080), Auth (9099), Storage (9199)
   * 2. STORE_PAGE_ASSETS_BUCKET environment variable set
   * 3. The functions emulator needs a dummy API_TOKEN_PEPPER (can be any
   *    value of at least 32 characters for emulator testing)
   *
   * This test uploads through the Hosting emulator's /api route (not the
   * standalone API test server) and seeds test data in the emulators the
   * Hosting emulator uses.
   *
   * Run with:
   *   STORE_PAGE_ASSETS_BUCKET=demo-bucket \
   *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
   *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
   *   npm run test:hosting
   */
  it('served asset has immutable cache and nosniff headers', { skip: !isAvailable }, async () => {
    if (!process.env.STORE_PAGE_ASSETS_BUCKET) {
      if (REQUIRE_HOSTING_EMULATOR) {
        assert.fail('STORE_PAGE_ASSETS_BUCKET must be set when REQUIRE_HOSTING_EMULATOR=true');
      }
      return;
    }

    const apiHealthRes = await fetch(`${HOSTING_EMULATOR}/api/health`).catch(() => null);
    if (!apiHealthRes || apiHealthRes.status !== 200) {
      assert.fail('Hosting emulator /api/health not responding - ensure the functions emulator is running');
    }

    const sharp = (await import('sharp')).default;

    const rawPixels = Buffer.alloc(600 * 600 * 3, 128);
    const minimalPng = await sharp(rawPixels, { raw: { width: 600, height: 600, channels: 3 } })
      .png()
      .toBuffer();
    const imageData = minimalPng.toString('base64');

    const { getTestDb, seedTestHierarchy, seedTestLocation, seedTestUsers } = await import('./testHelpers.js');
    await seedTestUsers();
    const suffix = `hdr${Date.now().toString(36)}`;
    const hierarchy = await seedTestHierarchy(suffix);
    const storeId = await seedTestLocation({
      storeNumber: `99${suffix.slice(-4)}`,
      name: 'Header Test Store',
      kind: 'store',
      lifecycle: 'active',
      districtId: hierarchy.districtId,
      regionId: hierarchy.regionId,
    });

    const db = getTestDb();
    await db.collection('storePages').doc(storeId).set({
      locationId: storeId,
      enabled: false,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const uploadRes = await fetch(`${HOSTING_EMULATOR}/api/app/store-page-assets/stores/${storeId}/photo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer test-token-admin',
      },
      body: JSON.stringify({ imageData, expectedVersion: 1 }),
    });

    assert.equal(uploadRes.status, 200, 'upload should succeed');
    const uploadBody = await uploadRes.json() as { data?: { assetId?: string } };
    assert.ok(uploadBody.data?.assetId, 'should return asset ID');

    const assetRes = await fetch(`${HOSTING_EMULATOR}/store-assets/${uploadBody.data.assetId}`);
    assert.equal(assetRes.status, 200, 'asset should return 200');

    const contentType = assetRes.headers.get('content-type');
    assert.ok(contentType?.startsWith('image/'), `should have image content-type, got ${contentType}`);

    const cacheControl = assetRes.headers.get('cache-control');
    assert.ok(cacheControl?.includes('public'), `cache-control should include public, got ${cacheControl}`);
    assert.ok(cacheControl?.includes('max-age=31536000'), `cache-control should include max-age=31536000, got ${cacheControl}`);
    assert.ok(cacheControl?.includes('immutable'), `cache-control should include immutable, got ${cacheControl}`);

    const nosniff = assetRes.headers.get('x-content-type-options');
    assert.equal(nosniff, 'nosniff', `should have nosniff header, got ${nosniff}`);
  });
});
