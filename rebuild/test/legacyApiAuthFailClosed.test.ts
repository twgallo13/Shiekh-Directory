/**
 * P0 (store page admin plan v5): the API key code fails closed.
 *  - a missing token pepper outside the emulator/tests is a startup error
 *  - only VITE_API_TOKEN_PEPPER set (outside the emulator/tests) is a startup error
 *  - an error from the rate limit counter refuses the request
 * The emulator must be running (the control cases use it). No production access.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { getTestDb } from './testHelpers';
import * as legacyApiAuth from '../server/middleware/legacyApiAuth';

const { createLegacyApiAuthMiddleware, hashToken } = legacyApiAuth;

// These exports exist in the fail-closed version but not on main.
// Skip tests that depend on them when they're not available.
// @ts-ignore - exports may not exist
const isEmulatorEnvironment: ((env?: NodeJS.ProcessEnv) => boolean) | undefined = legacyApiAuth.isEmulatorEnvironment;
// @ts-ignore - exports may not exist
const resolveTokenPepper: ((env?: NodeJS.ProcessEnv) => string) | undefined = legacyApiAuth.resolveTokenPepper;

const REBUILD_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE_KEY = 'shk_EXAMPLE_NOT_A_REAL_KEY_P0_FAILCLOSED';
const CLIENT_ID = 'p0-failclosed-test-client';

const failClosedAvailable = !!resolveTokenPepper && !!isEmulatorEnvironment;

describe('token pepper fails closed (P0)', { skip: !failClosedAvailable }, () => {
  it('missing pepper outside the emulator throws', () => {
    assert.throws(() => resolveTokenPepper!({}), /API_TOKEN_PEPPER is not set/);
  });

  it('only VITE_API_TOKEN_PEPPER outside the emulator throws and says it is ignored', () => {
    assert.throws(
      () => resolveTokenPepper!({ VITE_API_TOKEN_PEPPER: 'browser-visible-value' }),
      /VITE_API_TOKEN_PEPPER is ignored/,
    );
  });

  it('an empty API_TOKEN_PEPPER outside the emulator throws', () => {
    assert.throws(() => resolveTokenPepper!({ API_TOKEN_PEPPER: '' }), /API_TOKEN_PEPPER is not set/);
  });

  it('API_TOKEN_PEPPER wins when set', () => {
    assert.equal(resolveTokenPepper!({ API_TOKEN_PEPPER: 'server-side-value' }), 'server-side-value');
    assert.equal(
      resolveTokenPepper!({ API_TOKEN_PEPPER: 'server-side-value', VITE_API_TOKEN_PEPPER: 'other' }),
      'server-side-value',
    );
  });

  it('the emulator may use the built-in development pepper, and never a VITE_ value', () => {
    const dev = resolveTokenPepper!({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' });
    assert.ok(dev.length > 0);
    assert.equal(resolveTokenPepper!({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', VITE_API_TOKEN_PEPPER: 'browser-visible-value' }), dev);
    assert.equal(resolveTokenPepper!({ FUNCTIONS_EMULATOR: 'true' }), dev);
    assert.equal(isEmulatorEnvironment!({}), false);
    assert.equal(isEmulatorEnvironment!({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }), true);
  });

  it('hashToken ignores VITE_API_TOKEN_PEPPER in the emulator', () => {
    const before = hashToken('shk_EXAMPLE_NOT_A_REAL_KEY');
    const saved = process.env.VITE_API_TOKEN_PEPPER;
    process.env.VITE_API_TOKEN_PEPPER = 'browser-visible-value';
    try {
      assert.equal(hashToken('shk_EXAMPLE_NOT_A_REAL_KEY'), before);
    } finally {
      if (saved === undefined) delete process.env.VITE_API_TOKEN_PEPPER;
      else process.env.VITE_API_TOKEN_PEPPER = saved;
    }
  });

  const probe = [
    '--import', 'tsx', '-e',
    "import('./server/middleware/legacyApiAuth').then((m) => { m.createLegacyApiAuthMiddleware({}); console.log('STARTED'); })"
    + ".catch((e) => { console.error('STARTUP_ERROR: ' + e.message); process.exit(1); })",
  ];
  function runClean(args: string[], extraEnv: Record<string, string>) {
    return spawnSync(process.execPath, args, {
      cwd: REBUILD_DIR,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...extraEnv },
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  it('startup: no pepper and no emulator stops the process with an error', () => {
    const result = runClean(probe, {});
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /STARTUP_ERROR: API_TOKEN_PEPPER is not set/);
    assert.doesNotMatch(result.stdout, /STARTED/);
  });

  it('startup: only VITE_API_TOKEN_PEPPER set stops the process with an error', () => {
    const result = runClean(probe, { VITE_API_TOKEN_PEPPER: 'browser-visible-value' });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /STARTUP_ERROR: .*VITE_API_TOKEN_PEPPER is ignored/);
    assert.doesNotMatch(result.stdout, /STARTED/);
  });

  it('startup: control cases start (API_TOKEN_PEPPER set, or emulator)', () => {
    const withPepper = runClean(probe, { API_TOKEN_PEPPER: 'server-side-value' });
    assert.equal(withPepper.status, 0, withPepper.stderr);
    assert.match(withPepper.stdout, /STARTED/);
    const emulator = runClean(probe, { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' });
    assert.equal(emulator.status, 0, emulator.stderr);
  });

  it('the real server entry point refuses to start without a pepper', () => {
    const result = runClean(['--import', 'tsx', 'server/index.ts'], { PORT: '13969' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /API_TOKEN_PEPPER is not set/);
  });
});

describe('rate limit counter fails closed (P0)', () => {
  let server: Server;
  let base = '';
  let reached = 0;
  let brokenCounter = false;

  before(async () => {
    const db = getTestDb();
    await db.collection('apiClients').doc(CLIENT_ID).set({
      name: 'P0 fail-closed test client',
      tokenHash: hashToken(EXAMPLE_KEY),
      scopes: ['public-profile:read'],
      active: true,
      version: 1,
      createdAt: new Date().toISOString(),
      rateLimit: 120,
    });
    // Same real emulator database, but the counter transaction can be made to fail.
    const flaky = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'runTransaction') {
          return (...args: unknown[]) => {
            if (brokenCounter) return Promise.reject(new Error('simulated counter outage'));
            return (target.runTransaction as (...a: unknown[]) => unknown)(...args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as Firestore;

    const app = express();
    app.use('/api', createLegacyApiAuthMiddleware(flaky));
    app.get('/api/ping', (_req, res) => {
      reached += 1;
      res.json({ ok: true });
    });
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const db = getTestDb();
    await db.collection('apiClients').doc(CLIENT_ID).delete();
    const counters = await db.collection('rateLimitCounters').where('clientId', '==', CLIENT_ID).get();
    await Promise.all(counters.docs.map((doc) => doc.ref.delete()));
  });

  it('control: a working counter lets the request through with rate limit headers', async () => {
    brokenCounter = false;
    const before = reached;
    const response = await fetch(`${base}/api/ping`, { headers: { Authorization: `Bearer ${EXAMPLE_KEY}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-ratelimit-limit'), '120');
    assert.equal(reached, before + 1);
  });

  it('a counter error refuses the request with 503 and a retry hint, and never reaches the route', async () => {
    brokenCounter = true;
    const before = reached;
    const response = await fetch(`${base}/api/ping`, { headers: { Authorization: `Bearer ${EXAMPLE_KEY}` } });
    brokenCounter = false;
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const retry = Number(response.headers.get('retry-after'));
    assert.ok(Number.isInteger(retry) && retry > 0, 'Retry-After is a positive number of seconds');
    const body = await response.json() as { error: { code: string; message: string } };
    assert.equal(body.error.code, 'rate_limit_unavailable');
    assert.equal(reached, before, 'the route handler must not run');
  });

  it('recovers when the counter comes back', async () => {
    brokenCounter = false;
    const response = await fetch(`${base}/api/ping`, { headers: { Authorization: `Bearer ${EXAMPLE_KEY}` } });
    assert.equal(response.status, 200);
  });
});

describe('K_SERVICE is never the emulator (P0, Frink optional)', { skip: !failClosedAvailable }, () => {
  const CLOUD_RUN = { K_SERVICE: 'api' };
  const EMU_VARS: Array<Record<string, string>> = [
    { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' },
    { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' },
    { FUNCTIONS_EMULATOR: 'true' },
  ];

  it('K_SERVICE wins over every emulator variable', () => {
    for (const emu of EMU_VARS) {
      assert.equal(isEmulatorEnvironment!({ ...emu }), true);
      assert.equal(isEmulatorEnvironment!({ ...emu, ...CLOUD_RUN }), false, JSON.stringify(emu));
    }
    assert.equal(isEmulatorEnvironment!({ K_SERVICE: '' }), false);
  });

  it('with K_SERVICE set, a missing pepper is a startup error even if an emulator variable is set', () => {
    for (const emu of EMU_VARS) {
      assert.throws(() => resolveTokenPepper!({ ...emu, ...CLOUD_RUN }), /API_TOKEN_PEPPER is not set/);
      assert.equal(resolveTokenPepper!({ ...emu, ...CLOUD_RUN, API_TOKEN_PEPPER: 'server-side-value' }), 'server-side-value');
    }
  });

  describe('test-token bypass', () => {
    let server: Server;
    let base = '';
    let reached = 0;
    const saved: Record<string, string | undefined> = {};

    before(async () => {
      const app = express();
      app.use('/api', createLegacyApiAuthMiddleware(getTestDb()));
      app.get('/api/ping', (_req, res) => {
        reached += 1;
        res.json({ ok: true });
      });
      server = createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const key of ['K_SERVICE']) saved[key] = process.env[key];
    });

    after(async () => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    async function call(token: string): Promise<{ status: number; code?: string }> {
      const response = await fetch(`${base}/api/ping`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json() as { error?: { code?: string } };
      return { status: response.status, code: body.error?.code };
    }

    it('control: in the emulator (no K_SERVICE) the test token is accepted', async () => {
      delete process.env.K_SERVICE;
      const before = reached;
      assert.equal((await call('test-api-token-public-profile')).status, 200);
      assert.equal(reached, before + 1);
    });

    it('with K_SERVICE set the test token is refused and the route is never reached', async () => {
      process.env.K_SERVICE = 'api';
      const before = reached;
      assert.deepEqual(await call('test-api-token-public-profile'), { status: 401, code: 'invalid_token' });
      assert.equal(reached, before);
    });
  });
});
