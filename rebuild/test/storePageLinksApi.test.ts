import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { getTestDb, seedTestHierarchy, seedTestLocation, seedTestUsers } from './testHelpers';
import { API_BASE, api } from './storePageHttp';

const PUBLIC = 'test-api-token-public-profile';
const link = (n: number, extra: Record<string, unknown> = {}) => ({ id: `t${n}`, label: `Test link ${n}`, url: `https://events.example.test/${n}`, ...extra });

async function json(res: Response): Promise<any> {
  return res.json();
}

describe('store links, link spots and Customer Service API (P2)', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let storeId = '';
  let storeNumber = '';
  let settingsBefore: FirebaseFirestore.DocumentData | undefined;
  let settingsExisted = false;

  before(async () => {
    assert.equal((await fetch(`${API_BASE}/api/health`)).status, 200, 'API server must be running on the emulator');
    await seedTestUsers();
    const h = await seedTestHierarchy(`p2${suffix}`);
    storeNumber = `86${Date.now().toString().slice(-5)}`;
    storeId = await seedTestLocation({
      storeNumber, name: 'P2 Test Store', kind: 'store', lifecycle: 'active', districtId: h.districtId, regionId: h.regionId,
    });
    const db = getTestDb();
    await db.collection('storePages').doc(storeId).set({
      reviewUrl: 'https://g.page/r/p2test/review', websiteUrl: null, magentoStoreId: null, pageEnabled: true,
      version: 1, updatedAt: new Date().toISOString(), updatedBy: 'test',
    });
    const snap = await db.collection('settings').doc('storePageDefaults').get();
    settingsExisted = snap.exists;
    settingsBefore = snap.data();
  });

  after(async () => {
    const ref = getTestDb().collection('settings').doc('storePageDefaults');
    if (settingsExisted && settingsBefore) await ref.set(settingsBefore);
    else await ref.delete();
  });

  async function pageVersion(): Promise<number> {
    const res = await api(`/api/app/store-pages/${storeId}`, 'test-token-admin');
    return (await json(res)).data.version;
  }
  async function settingsVersion(): Promise<number> {
    const res = await api('/api/app/admin/store-page-defaults', 'test-token-admin');
    return (await json(res)).data.version;
  }
  async function putLinks(token: string, links: unknown, expectedVersion?: number, extra: Record<string, unknown> = {}) {
    return api(`/api/app/store-pages/${storeId}/links`, token, {
      method: 'PUT', body: JSON.stringify({ expectedVersion: expectedVersion ?? await pageVersion(), links, ...extra }),
    });
  }
  async function putSettings(token: string, body: Record<string, unknown>) {
    return api('/api/app/admin/store-page-settings', token, {
      method: 'PUT', body: JSON.stringify({ expectedVersion: await settingsVersion(), ...body }),
    });
  }

  it('Admins and Stewards save store links; Leader, Viewer and no sign-in are refused', async () => {
    assert.equal((await putLinks('test-token-steward', [link(1)])).status, 200);
    assert.equal((await putLinks('test-token-admin', [link(1), link(2)])).status, 200);
    for (const token of ['test-token-leader', 'test-token-viewer']) {
      assert.equal((await putLinks(token, [link(9)])).status, 403, token);
    }
    assert.equal((await putLinks('', [link(9)])).status, 401);
    const read = await json(await api(`/api/app/store-pages/${storeId}`, 'test-token-admin'));
    assert.deepEqual(read.data.links.map((l: { id: string }) => l.id), ['t1', 't2']);
  });

  it('refuses http links and other bad rows with 400, and stray fields such as the max', async () => {
    const http = await putLinks('test-token-admin', [link(1, { url: 'http://events.example.test/1' })]);
    assert.equal(http.status, 400);
    assert.equal((await json(http)).error.code, 'invalid_links');
    const userinfo = await putLinks('test-token-admin', [link(1, { url: 'https://u:p@events.example.test/1' })]);
    assert.equal(userinfo.status, 400);
    const sneaky = await putLinks('test-token-steward', [link(1)], undefined, { linkGridMax: 3 });
    assert.equal(sneaky.status, 400);
    assert.equal((await json(sneaky)).error.code, 'invalid_field');
  });

  it('refuses the 13th link with 409 link_limit (review counts toward 12)', async () => {
    const company = await json(await api(`/api/app/store-pages/${storeId}`, 'test-token-admin'));
    const fixed = company.data.tiles.filter((t: { visible: boolean }) => t.visible).length;
    const room = 12 - fixed;
    const ok = await putLinks('test-token-admin', Array.from({ length: room }, (_, i) => link(i + 1)));
    assert.equal(ok.status, 200);
    const over = await putLinks('test-token-admin', Array.from({ length: room + 1 }, (_, i) => link(i + 1)));
    assert.equal(over.status, 409);
    assert.equal((await json(over)).error.code, 'link_limit');
  });

  it('stale version is a 409 conflict', async () => {
    const v = await pageVersion();
    const res = await putLinks('test-token-admin', [link(1)], v - 1);
    assert.equal(res.status, 409);
    assert.equal((await json(res)).error.code, 'version_conflict');
  });

  it('logs who, when, old and new for a link change, and undo restores the old list', async () => {
    const db = getTestDb();
    assert.equal((await putLinks('test-token-admin', [link(1)])).status, 200);
    const v = await pageVersion();
    const save = await putLinks('test-token-steward', [link(1), link(5, { label: 'Undo me' })]);
    assert.equal(save.status, 200);
    const audits = await db.collection('auditLog').where('entityId', '==', storeId).where('newVersion', '==', v + 1).get();
    assert.equal(audits.size, 1);
    const entry = audits.docs[0].data();
    assert.equal(entry.userId, 'steward');
    assert.equal(entry.userRole, 'Steward');
    assert.ok(entry.timestamp);
    assert.equal(entry.changes[0].field, 'links');
    assert.deepEqual(JSON.parse(entry.changes[0].oldValue).map((l: { id: string }) => l.id), ['t1']);
    assert.deepEqual(JSON.parse(entry.changes[0].newValue).map((l: { id: string }) => l.id), ['t1', 't5']);
    const read = await json(await api(`/api/app/store-pages/${storeId}`, 'test-token-steward'));
    assert.equal(read.data.canUndoLinks, true);

    const leaderUndo = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-leader', { method: 'POST', body: JSON.stringify({ expectedVersion: v + 1 }) });
    assert.equal(leaderUndo.status, 403);
    const undo = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v + 1 }) });
    assert.equal(undo.status, 200);
    assert.deepEqual((await json(undo)).data.links.map((l: { id: string }) => l.id), ['t1']);
    const undoAudit = await db.collection('auditLog').where('entityId', '==', storeId).where('newVersion', '==', v + 2).get();
    assert.equal(undoAudit.size, 1, 'undo is a new logged change');
    const again = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v + 2 }) });
    assert.equal(again.status, 409);
    assert.equal((await json(again)).error.code, 'nothing_to_undo');
  });

  it('undo is refused once something newer was saved', async () => {
    assert.equal((await putLinks('test-token-admin', [link(1), link(2)])).status, 200);
    const v = await pageVersion();
    await getTestDb().collection('storePages').doc(storeId).update({ version: v + 1 });
    const res = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v + 1 }) });
    assert.equal(res.status, 409);
    assert.equal((await json(res)).error.code, 'nothing_to_undo');
  });

  it('only Admins change the link spots and Customer Service (403 for everyone else)', async () => {
    for (const token of ['test-token-steward', 'test-token-leader', 'test-token-viewer']) {
      const res = await api('/api/app/admin/store-page-settings', token, { method: 'PUT', body: JSON.stringify({ expectedVersion: 0, linkGridMax: 6 }) });
      assert.equal(res.status, 403, token);
      const cs = await api('/api/app/admin/store-page-settings', token, { method: 'PUT', body: JSON.stringify({ expectedVersion: 0, customerService: { phone: '', email: 'a@example.test' } }) });
      assert.equal(cs.status, 403, token);
      const undo = await api('/api/app/admin/store-page-settings/undo', token, { method: 'POST', body: JSON.stringify({ expectedVersion: 0 }) });
      assert.equal(undo.status, 403, token);
    }
  });

  it('accepts 3, 6, 9 and 12 and refuses 2, 4, 5, 13, 15 and text', async () => {
    for (const n of [3, 6, 9, 12]) {
      const res = await putSettings('test-token-admin', { linkGridMax: n });
      assert.ok(res.status === 200 || res.status === 400, `${n}`);
      if (res.status === 400) assert.equal((await json(res)).error.code, 'no_changes');
      const read = await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'));
      assert.equal(read.data.linkGridMax, n);
    }
    for (const bad of [2, 4, 5, 13, 15, '9', 'nine', null]) {
      const res = await putSettings('test-token-admin', { linkGridMax: bad });
      assert.equal(res.status, 400, String(bad));
      assert.equal((await json(res)).error.code, 'invalid_link_grid_max');
    }
  });

  it('logs and undoes a max change and a Customer Service change; empty phone means email only', async () => {
    const db = getTestDb();
    const startIso = new Date().toISOString();
    assert.ok([200, 400].includes((await putSettings('test-token-admin', { linkGridMax: 9 })).status));
    const v = await settingsVersion();
    const saved = await putSettings('test-token-admin', { linkGridMax: 6, customerService: { phone: '', email: '' } });
    assert.equal(saved.status, 200);
    const body = await json(saved);
    assert.equal(body.data.linkGridMax, 6);
    assert.deepEqual(body.data.customerService, { phone: '', email: 'support@shiekh.com' });
    const audits = await db.collection('auditLog').where('entityId', '==', 'defaults').where('newVersion', '==', v + 1).where('timestamp', '>=', startIso).get();
    assert.equal(audits.size, 1);
    const entry = audits.docs[0].data();
    assert.equal(entry.userId, 'admin');
    const byField = Object.fromEntries(entry.changes.map((c: { field: string }) => [c.field, c]));
    assert.equal(byField.linkGridMax.oldValue, 9);
    assert.equal(byField.linkGridMax.newValue, 6);
    assert.ok(byField.customerService, 'Customer Service change is logged');

    const feed = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    assert.equal(feed.linkGridMax, 6);
    assert.deepEqual(feed.customerService, { phone: '', email: 'support@shiekh.com' });

    const undo = await api('/api/app/admin/store-page-settings/undo', 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v + 1 }) });
    assert.equal(undo.status, 200);
    const restored = await json(undo);
    assert.equal(restored.data.linkGridMax, 9);
    const undoAudit = await db.collection('auditLog').where('entityId', '==', 'defaults').where('newVersion', '==', v + 2).where('timestamp', '>=', startIso).get();
    assert.equal(undoAudit.size, 1);
  });

  it('refuses a bad Customer Service value', async () => {
    const res = await putSettings('test-token-admin', { customerService: { phone: 'call us', email: 'support@shiekh.com' } });
    assert.equal(res.status, 400);
    assert.equal((await json(res)).error.code, 'invalid_customer_service');
  });

  it('the feed falls back to 9 when the saved max is out of range, and sends store blocks with status', async () => {
    const db = getTestDb();
    await db.collection('settings').doc('storePageDefaults').set({ linkGridMax: 13 }, { merge: true });
    assert.equal((await putLinks('test-token-admin', [link(1), link(2, { featured: true, endDate: '2020-01-01' })])).status, 200);
    const feed = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    assert.equal(feed.linkGridMax, 9);
    const store = feed.stores[0];
    assert.deepEqual(store.blocks.map((b: { id: string; status: string; order: number }) => [b.id, b.order, b.status]), [['t2', 1, 'ended'], ['t1', 2, 'active']]);
    await db.collection('settings').doc('storePageDefaults').set({ linkGridMax: 9 }, { merge: true });
  });

  it('a page-off store sends no blocks', async () => {
    const db = getTestDb();
    await db.collection('storePages').doc(storeId).update({ pageEnabled: false });
    const feed = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    assert.equal(feed.stores[0].blocks, undefined);
    await db.collection('storePages').doc(storeId).update({ pageEnabled: true });
  });
});
