import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { getTestDb, seedTestHierarchy, seedTestLocation, seedTestUsers } from './testHelpers';
import { API_BASE, api } from './storePageHttp';
import { hashSessionId } from '../server/services/tokenAuth';
import { AUDIT_VALUE_MAX, capAuditValue } from '../server/storePage/linkRoutes';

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
    // Leave no store at 12 buttons: a full test store would block company links in other test files.
    await getTestDb().collection('storePages').doc(storeId).delete();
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
    assert.deepEqual(read.data.undoFields, ['links'], 'the screen can say what undo restores');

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

  it('refuses save and undo with 409 stored_links_invalid when saved links cannot be read, and never writes [] back (Frink R2)', async () => {
    const db = getTestDb();
    assert.equal((await putLinks('test-token-admin', [link(1), link(2)])).status, 200);
    const ref = db.collection('storePages').doc(storeId);
    const bad = [{ id: 't1', label: 'Test link 1', url: 'http://old-rule.example.test/1' }, link(2)];
    await ref.update({ links: bad });
    const v = await pageVersion();
    // Save that changes only the order or Featured: refused, links untouched.
    for (const extra of [{ order: ['shop', 'review'] }, { reviewFeatured: false }]) {
      const res = await api(`/api/app/store-pages/${storeId}/links`, 'test-token-admin', {
        method: 'PUT', body: JSON.stringify({ expectedVersion: v, ...extra }),
      });
      assert.equal(res.status, 409, JSON.stringify(extra));
      const body = await json(res);
      assert.equal(body.error.code, 'stored_links_invalid');
      assert.match(body.error.message, /could not be read, so nothing was changed/);
    }
    assert.deepEqual((await ref.get()).data()?.links, bad, 'links are left as they were, not emptied');
    // Undo while the current links cannot be read: refused.
    await ref.update({ lastChange: { fields: ['order'], oldValues: { links: [link(1)], order: [] }, newVersion: v, by: 'test', at: new Date().toISOString() } });
    const undo = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v }) });
    assert.equal(undo.status, 409);
    assert.equal((await json(undo)).error.code, 'stored_links_invalid');
    assert.deepEqual((await ref.get()).data()?.links, bad);
    // Undo whose saved old links cannot be read: refused too.
    await ref.update({ links: [link(1)], lastChange: { fields: ['links'], oldValues: { links: bad }, newVersion: v, by: 'test', at: new Date().toISOString() } });
    const undo2 = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: v }) });
    assert.equal(undo2.status, 409);
    assert.equal((await json(undo2)).error.code, 'stored_links_invalid');
    assert.deepEqual((await ref.get()).data()?.links, [link(1)]);
    assert.equal(Number((await ref.get()).data()?.version), v, 'nothing was written');
    await ref.update({ lastChange: null });
  });

  it('edit and undo routes refuse a Store session, Viewer and Steward undo of settings, and an app key (Frink O3)', async () => {
    const db = getTestDb();
    const sessionId = `p2-session-${suffix}`;
    await db.collection('storeSessions').doc(hashSessionId(sessionId)).set({
      locationId: storeId, storeNumber, email: 'store-session@example.test', revoked: false,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    try {
      const v = await pageVersion();
      const session = `StoreSession ${sessionId}`;
      assert.equal((await putLinks(session, [link(1)], v)).status, 403, 'store session: links');
      assert.equal((await api(`/api/app/store-pages/${storeId}/links/undo`, session, { method: 'POST', body: JSON.stringify({ expectedVersion: v }) })).status, 403, 'store session: undo');
      assert.equal((await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-viewer', { method: 'POST', body: JSON.stringify({ expectedVersion: v }) })).status, 403, 'viewer: undo');
      const sv = await settingsVersion();
      for (const token of ['test-token-viewer', 'test-token-steward', session]) {
        const res = await api('/api/app/admin/store-page-settings/undo', token, { method: 'POST', body: JSON.stringify({ expectedVersion: sv }) });
        assert.equal(res.status, 403, `${token}: settings undo`);
      }
      for (const [method, path] of [['PUT', `/api/app/store-pages/${storeId}/links`], ['POST', `/api/app/store-pages/${storeId}/links/undo`], ['PUT', '/api/app/admin/store-page-settings'], ['POST', '/api/app/admin/store-page-settings/undo']] as const) {
        const res = await api(path, PUBLIC, { method, body: JSON.stringify({ expectedVersion: v, links: [link(1)] }) });
        assert.ok(res.status === 401 || res.status === 403, `app key on ${method} ${path}: ${res.status}`);
      }
      assert.equal(Number((await db.collection('storePages').doc(storeId).get()).data()?.version), v, 'nothing was written');
    } finally {
      await db.collection('storeSessions').doc(hashSessionId(sessionId)).delete();
    }
  });

  it('audit old and new values are size-capped (Frink O5, plan §4.6)', () => {
    assert.equal(capAuditValue('short'), 'short');
    assert.equal(capAuditValue(5), 5);
    assert.equal(capAuditValue(null), null);
    const long = 'x'.repeat(AUDIT_VALUE_MAX + 50);
    const capped = capAuditValue(long) as string;
    assert.ok(capped.length < long.length);
    assert.ok(capped.startsWith('x'.repeat(100)));
    assert.match(capped, new RegExp(`cut, ${long.length} characters in total`));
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

    const afterSave = await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'));
    assert.deepEqual(afterSave.data.undoFields.sort(), ['customerService', 'linkGridMax']);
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
    // Company links depend on shared settings other test files change, so check only this store's buttons.
    const own = store.blocks.filter((b: { scope: string }) => b.scope === 'store');
    assert.deepEqual(own.map((b: { id: string; status: string }) => [b.id, b.status]), [['review', 'active'], ['t2', 'ended'], ['t1', 'active']]);
    assert.deepEqual(store.blocks.slice(0, 2).map((b: { id: string; order: number }) => [b.id, b.order]), [['review', 1], ['t2', 2]]);
    await db.collection('settings').doc('storePageDefaults').set({ linkGridMax: 9 }, { merge: true });
  });

  it('a page-off store sends no blocks', async () => {
    const db = getTestDb();
    await db.collection('storePages').doc(storeId).update({ pageEnabled: false });
    const feed = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    assert.equal(feed.stores[0].blocks, undefined);
    await db.collection('storePages').doc(storeId).update({ pageEnabled: true });
  });

  async function readPage(): Promise<any> {
    return (await json(await api(`/api/app/store-pages/${storeId}`, 'test-token-admin'))).data;
  }
  async function patchPage(body: Record<string, unknown>) {
    return api(`/api/app/store-pages/${storeId}`, 'test-token-admin', {
      method: 'PATCH', body: JSON.stringify({ expectedVersion: (await readPage()).version, ...body }),
    });
  }
  function counted(page: any): number {
    const company = page.company.filter((c: any) => c.show && c.url && !page.companyOverrides[c.key]?.hidden).length;
    return (page.reviewUrl ? 1 : 0) + (page.shopTileVisible ? 1 : 0) + company + page.links.length;
  }

  it('Stewards save company link changes, button order and review featured; the feed sends the full list', async () => {
    const db = getTestDb();
    const tiles = (await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'))).data;
    const nextTiles = { ...tiles.tiles, rewards: { label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true } };
    const put = await api('/api/app/admin/store-page-defaults', 'test-token-admin', {
      method: 'PUT', body: JSON.stringify({ expectedVersion: tiles.version, tiles: nextTiles }),
    });
    assert.equal(put.status, 200, 'company rewards link on');
    assert.equal((await putLinks('test-token-admin', [link(1)])).status, 200);
    const res = await api(`/api/app/store-pages/${storeId}/links`, 'test-token-steward', {
      method: 'PUT',
      body: JSON.stringify({
        expectedVersion: await pageVersion(),
        order: ['store:t1', 'company:rewards', 'review'],
        companyOverrides: { rewards: { label: 'Store rewards', moved: true } },
        reviewFeatured: false,
      }),
    });
    assert.equal(res.status, 200);
    const page = await readPage();
    assert.deepEqual(page.companyOverrides, { rewards: { label: 'Store rewards', moved: true } });
    assert.equal(page.reviewFeatured, false);
    const feed = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    const blocks = feed.stores[0].blocks.map((b: any) => [b.id, b.type, b.scope, b.label]);
    assert.deepEqual(blocks.slice(0, 3), [['t1', 'link', 'store', 'Test link 1'], ['rewards', 'link', 'company', 'Store rewards'], ['review', 'review', 'store', 'Review us']]);
    const audit = await db.collection('auditLog').where('entityId', '==', storeId).where('newVersion', '==', page.version).get();
    assert.deepEqual(audit.docs[0].data().changes.map((c: any) => c.field).sort(), ['companyOverrides', 'order', 'reviewFeatured']);

    const hide = await putLinks('test-token-steward', undefined as unknown as never, undefined, {});
    assert.equal(hide.status, 400, 'links: undefined plus nothing else is no_changes');
    const hidden = await api(`/api/app/store-pages/${storeId}/links`, 'test-token-steward', {
      method: 'PUT', body: JSON.stringify({ expectedVersion: page.version, companyOverrides: { rewards: { hidden: true } } }),
    });
    assert.equal(hidden.status, 200);
    const feed2 = await json(await api(`/api/public-profile/v1/stores/${storeNumber}`, PUBLIC));
    assert.equal(feed2.stores[0].blocks.some((b: any) => b.id === 'rewards'), false, 'hidden company link is not in the feed');
    const undo = await api(`/api/app/store-pages/${storeId}/links/undo`, 'test-token-admin', { method: 'POST', body: JSON.stringify({ expectedVersion: page.version + 1 }) });
    assert.equal(undo.status, 200);
    assert.deepEqual((await readPage()).companyOverrides, { rewards: { label: 'Store rewards', moved: true } }, 'undo restores the company change');
  });

  it('refuses bad company changes and order', async () => {
    const v = await pageVersion();
    for (const body of [
      { companyOverrides: { nope: { hidden: true } } },
      { companyOverrides: { rewards: { url: 'http://x.example.test' } } },
      { companyOverrides: { rewards: { icon: '<script>' } } },
      { order: ['review', 'review'] },
      { order: ['company:nope'] },
      { reviewFeatured: 'yes' },
    ]) {
      const res = await api(`/api/app/store-pages/${storeId}/links`, 'test-token-admin', { method: 'PUT', body: JSON.stringify({ expectedVersion: v, ...body }) });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it('12-button cap on every path: review, shop and a company link turning on each get 409 link_limit', async () => {
    await getTestDb().collection('storePages').doc(storeId).update({ companyOverrides: {}, order: [], magentoStoreId: null });
    let page = await readPage();
    const room = 12 - (counted(page) - page.links.length);
    assert.equal((await putLinks('test-token-admin', Array.from({ length: room }, (_, i) => link(i + 1)))).status, 200);
    page = await readPage();
    assert.equal(counted(page), 12);

    const shop = await patchPage({ magentoStoreId: String(((Date.now() % 800000) + 100000)) });
    assert.equal(shop.status, 409);
    assert.equal((await json(shop)).error.code, 'link_limit');

    assert.equal((await patchPage({ reviewUrl: null })).status, 200, 'turning review off is fine');
    assert.equal((await putLinks('test-token-admin', Array.from({ length: room + 1 }, (_, i) => link(i + 1)))).status, 200, 'back to 12 with one more store link');
    const review = await patchPage({ reviewUrl: 'https://g.page/r/p2test/review' });
    assert.equal(review.status, 409);
    assert.equal((await json(review)).error.code, 'link_limit');

    const defaults = (await json(await api('/api/app/admin/store-page-defaults', 'test-token-admin'))).data;
    const off = (['returns', 'card', 'launch', 'instagram', 'app'] as const).find((k) => !defaults.tiles[k].show);
    assert.ok(off, 'a company tile that is off');
    const row = off === 'app'
      ? { label: 'App', iosUrl: 'https://apps.apple.com/us/app/example/id1', androidUrl: null, show: true }
      : { label: 'Company', url: off === 'instagram' ? 'https://www.instagram.com/example' : 'https://www.shiekh.com/example', show: true };
    const turnOn = await api('/api/app/admin/store-page-defaults', 'test-token-admin', {
      method: 'PUT', body: JSON.stringify({ expectedVersion: defaults.version, tiles: { ...defaults.tiles, [off]: row } }),
    });
    assert.equal(turnOn.status, 409);
    const body = await json(turnOn);
    assert.equal(body.error.code, 'link_limit');
    assert.match(body.error.message, /over 12 buttons/);

    // Hiding a company link frees a spot.
    page = await readPage();
    const shown = page.company.find((c: any) => c.show && c.url);
    if (shown) {
      const hide = await api(`/api/app/store-pages/${storeId}/links`, 'test-token-admin', {
        method: 'PUT', body: JSON.stringify({ expectedVersion: page.version, companyOverrides: { [shown.key]: { hidden: true } } }),
      });
      assert.equal(hide.status, 200);
      assert.equal(counted(await readPage()), 11);
    }
  });
});
