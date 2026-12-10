import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { getTestDb, seedTestHierarchy, seedTestLocation, seedTestUsers } from './testHelpers';
import { API_BASE, api } from './storePageHttp';
import { hashSessionId } from '../server/services/tokenAuth';

/**
 * Stewards see All stores read-only (Theo, Dec 9, 2026, 1:17 PM PT).
 * The read is its own route (GET /api/app/store-page-defaults-view); every admin route and every write stays Admin-only.
 */
const PUBLIC = 'test-api-token-public-profile';
const VIEW = '/api/app/store-page-defaults-view';
const VIEW_KEYS = ['customerService', 'defaultImage', 'defaultStoreImageUrl', 'findStoreUrl', 'linkGridMax', 'tiles', 'updatedAt', 'version'];

async function json(res: Response): Promise<any> {
  return res.json();
}

describe('Steward read-only All stores API', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let storeId = '';
  let storeNumber = '';
  let settingsBefore: FirebaseFirestore.DocumentData | undefined;
  let settingsExisted = false;
  const sessionId = `steward-view-${suffix}`;

  before(async () => {
    assert.equal((await fetch(`${API_BASE}/api/health`)).status, 200, 'API server must be running on the emulator');
    await seedTestUsers();
    const h = await seedTestHierarchy(`sv${suffix}`);
    storeNumber = `87${Date.now().toString().slice(-5)}`;
    storeId = await seedTestLocation({
      storeNumber, name: 'Steward View Test Store', kind: 'store', lifecycle: 'active', districtId: h.districtId, regionId: h.regionId,
    });
    const db = getTestDb();
    await db.collection('storeSessions').doc(hashSessionId(sessionId)).set({
      locationId: storeId, storeNumber, email: 'steward-view@example.test', revoked: false,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    const snap = await db.collection('settings').doc('storePageDefaults').get();
    settingsExisted = snap.exists;
    settingsBefore = snap.data();
  });

  after(async () => {
    const db = getTestDb();
    await db.collection('storeSessions').doc(hashSessionId(sessionId)).delete();
    const ref = db.collection('settings').doc('storePageDefaults');
    if (settingsExisted && settingsBefore) await ref.set(settingsBefore);
    else await ref.delete();
    await db.collection('locations').doc(storeId).delete().catch(() => {});
  });

  async function adminVersion(): Promise<number> {
    return (await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'))).data.version;
  }

  it('read role matrix: Admin and Steward 200; Leader, Store and Viewer 403; no sign-in 401; the app key is refused', async () => {
    assert.equal((await api(VIEW, 'test-token-admin')).status, 200);
    assert.equal((await api(VIEW, 'test-token-steward')).status, 200);
    for (const token of ['test-token-leader', 'test-token-viewer', `StoreSession ${sessionId}`]) {
      const res = await api(VIEW, token);
      assert.equal(res.status, 403, token);
      assert.equal((await json(res)).data, undefined, `${token}: no data in a refusal`);
    }
    assert.equal((await api(VIEW, null)).status, 401);
    const key = await api(VIEW, PUBLIC);
    assert.ok(key.status === 401 || key.status === 403, `app key: ${key.status}`);
    assert.equal((await json(key)).data, undefined);
  });

  it('the Steward read carries only what the All stores screen shows (no updatedBy, no undo fields) and matches the Admin data', async () => {
    // Make sure someone has "saved last", so a leak of updatedBy would be visible.
    const v = await adminVersion();
    const save = await api('/api/app/admin/store-page-settings', 'test-token-admin', {
      method: 'PUT', body: JSON.stringify({ expectedVersion: v, linkGridMax: 9 }),
    });
    assert.equal(save.status, 200);
    const admin = (await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'))).data;
    assert.ok(admin.updatedBy, 'Admin payload has updatedBy');
    assert.equal(admin.canUndoSettings, true);
    const steward = (await json(await api(VIEW, 'test-token-steward'))).data;
    assert.deepEqual(Object.keys(steward).sort(), VIEW_KEYS);
    for (const k of VIEW_KEYS) assert.deepEqual(steward[k], admin[k], k);
    const adminView = (await json(await api(VIEW, 'test-token-admin'))).data;
    assert.deepEqual(adminView, steward);
    assert.ok(!JSON.stringify(steward).includes(String(admin.updatedBy)), 'saver identity does not leak');
  });

  it('the Steward gets 403 on every defaults and settings write, nothing is written and the version stays put', async () => {
    const v = await adminVersion();
    const tiles = (await json(await api(VIEW, 'test-token-admin'))).data.tiles;
    const attempts: [string, string, Record<string, unknown>][] = [
      ['PUT', '/api/app/admin/store-page-defaults', { expectedVersion: v, tiles, findStoreUrl: '', defaultStoreImageUrl: '' }],
      ['PUT', '/api/app/admin/store-page-settings', { expectedVersion: v, linkGridMax: 6 }],
      ['PUT', '/api/app/admin/store-page-settings', { expectedVersion: v, customerService: { phone: '', email: 'x@example.test' } }],
      ['POST', '/api/app/admin/store-page-settings/undo', { expectedVersion: v }],
      ['PUT', '/api/app/admin/store-page-defaults', { expectedVersion: v, tiles }],
    ];
    for (const [method, path, body] of attempts) {
      const res = await api(path, 'test-token-steward', { method, body: JSON.stringify(body) });
      assert.equal(res.status, 403, `${method} ${path}`);
    }
    // The view route itself accepts no writes.
    for (const method of ['PUT', 'POST', 'PATCH', 'DELETE']) {
      const res = await api(VIEW, 'test-token-steward', { method, body: JSON.stringify({ expectedVersion: v, linkGridMax: 3 }) });
      assert.ok(res.status >= 400, `${method} on the view route: ${res.status}`);
    }
    assert.equal(await adminVersion(), v, 'version unchanged');
    const doc = (await getTestDb().collection('settings').doc('storePageDefaults').get()).data();
    assert.equal(doc?.linkGridMax, 9, 'link spots unchanged');
  });

  it('the Steward is still refused on other admin routes, including reads', async () => {
    for (const path of ['/api/app/admin/users', '/api/app/admin/store-page-defaults', '/api/app/admin/api-clients']) {
      const res = await api(path, 'test-token-steward');
      assert.equal(res.status, 403, path);
      assert.equal((await json(res)).data, undefined);
    }
    assert.equal((await api('/api/app/admin/users', 'test-token-admin')).status, 200);
  });
});
