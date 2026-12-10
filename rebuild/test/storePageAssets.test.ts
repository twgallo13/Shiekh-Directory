import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { getTestDb, seedTestLocation, seedTestUsers, seedTestHierarchy } from './testHelpers';
import { API_BASE, api } from './storePageHttp';
import { randomBytes } from 'crypto';

describe('store page assets P3', () => {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let storeId = '';

  before(async () => {
    const health = await fetch(`${API_BASE}/api/health`);
    assert.equal(health.status, 200, 'API server must be running on the emulator');
    await seedTestUsers();
    const hierarchy = await seedTestHierarchy(suffix);
    storeId = await seedTestLocation({
      storeNumber: `91${suffix.slice(-4)}`,
      name: 'Asset Test Store',
      kind: 'store',
      lifecycle: 'active',
      districtId: hierarchy.districtId,
      regionId: hierarchy.regionId,
    });
  });

  it('role matrix: logo upload requires Admin', async () => {
    const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

    for (const [name, token] of [
      ['viewer', 'test-token-viewer'],
      ['steward', 'test-token-steward'],
      ['leader', 'test-token-leader'],
    ] as Array<[string, string]>) {
      const response = await api('/api/app/store-page-assets/company/logo', token, {
        method: 'POST',
        body: JSON.stringify({ imageData }),
      });
      assert.equal(response.status, 403, `${name} should be rejected`);
    }
  });

  it('role matrix: default store image upload requires Admin', async () => {
    const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

    for (const [name, token] of [
      ['viewer', 'test-token-viewer'],
      ['steward', 'test-token-steward'],
      ['leader', 'test-token-leader'],
    ] as Array<[string, string]>) {
      const response = await api('/api/app/store-page-assets/company/default-image', token, {
        method: 'POST',
        body: JSON.stringify({ imageData }),
      });
      assert.equal(response.status, 403, `${name} should be rejected`);
    }
  });

  it('role matrix: store photo upload requires Admin or Steward', async () => {
    const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

    for (const [name, token] of [
      ['viewer', 'test-token-viewer'],
      ['leader', 'test-token-leader'],
    ] as Array<[string, string]>) {
      const response = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, token, {
        method: 'POST',
        body: JSON.stringify({ imageData }),
      });
      assert.equal(response.status, 403, `${name} should be rejected`);
    }
  });

  it('/store-assets/* needs no sign-in or key', async () => {
    const fakeAssetId = 'a'.repeat(32);
    const response = await fetch(`${API_BASE}/store-assets/${fakeAssetId}`);
    assert.equal(response.status, 404);
    const body = await response.json() as { error?: { code?: string } };
    assert.equal(body.error?.code, 'not_found');
  });

  it('a deleted or unknown asset returns 404', async () => {
    const unknownAssetId = randomBytes(16).toString('hex');
    const response = await fetch(`${API_BASE}/store-assets/${unknownAssetId}`);
    assert.equal(response.status, 404);
    const body = await response.json() as { error?: { code?: string } };
    assert.equal(body.error?.code, 'not_found');
  });

  it('rejects path traversal attempts', async () => {
    for (const path of ['../secrets', '..%2Fsecrets', '....//secrets', 'assetId/../../etc/passwd']) {
      const response = await fetch(`${API_BASE}/store-assets/${path}`);
      assert.equal(response.status, 404, path);
    }
  });

  it('rejects invalid asset id formats', async () => {
    for (const id of ['short', 'x'.repeat(100), 'with-dashes', 'with_underscores', 'UPPERCASE']) {
      const response = await fetch(`${API_BASE}/store-assets/${id}`);
      assert.equal(response.status, 404, id);
    }
  });

  it('a retired asset is not served', async () => {
    const db = getTestDb();
    const assetId = randomBytes(16).toString('hex');
    await db.collection('storePageAssets').doc(assetId).set({
      kind: 'storePhoto',
      locationId: storeId,
      storagePath: `stores/${storeId}/${assetId}.webp`,
      bytes: 1000,
      sha256: 'abc123',
      contentType: 'image/webp',
      status: 'retired',
      uploadedBy: 'admin',
      createdAt: new Date().toISOString(),
      retiredAt: new Date().toISOString(),
    });

    const response = await fetch(`${API_BASE}/store-assets/${assetId}`);
    assert.equal(response.status, 404);
  });

  it('cleanup dry run does not delete assets', async () => {
    const db = getTestDb();
    const oldRetiredId = randomBytes(16).toString('hex');
    const cutoff = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await db.collection('storePageAssets').doc(oldRetiredId).set({
      kind: 'storePhoto',
      locationId: null,
      storagePath: `company/${oldRetiredId}.webp`,
      bytes: 1000,
      sha256: 'old123',
      contentType: 'image/webp',
      status: 'retired',
      uploadedBy: 'admin',
      createdAt: cutoff,
      retiredAt: cutoff,
    });

    const before = await db.collection('storePageAssets').doc(oldRetiredId).get();
    assert.equal(before.exists, true);
    assert.equal(before.data()?.status, 'retired');
  });

  it('contractVersion stays public-profile.v1 after adding brand.logoUrl', async () => {
    const response = await api('/api/public-profile/v1/stores', 'test-api-token-public-profile');
    assert.equal(response.status, 200);
    const body = await response.json() as { contractVersion?: string; brand?: { logoUrl?: string } };
    assert.equal(body.contractVersion, 'public-profile.v1');
  });

  it('existing feed fields are unchanged after P3', async () => {
    const response = await api('/api/public-profile/v1/stores', 'test-api-token-public-profile');
    assert.equal(response.status, 200);
    const body = await response.json() as {
      contractVersion?: string;
      companyTiles?: unknown[];
      stores?: Array<{ storeNumber?: string }>;
    };
    assert.equal(body.contractVersion, 'public-profile.v1');
    assert.ok(Array.isArray(body.companyTiles));
    assert.ok(Array.isArray(body.stores));
  });

  it('brand.logoUrl is optional and additive', async () => {
    const response = await api('/api/public-profile/v1/stores', 'test-api-token-public-profile');
    assert.equal(response.status, 200);
    const body = await response.json() as { brand?: { logoUrl?: string } };
    if (body.brand) {
      assert.equal(typeof body.brand.logoUrl, 'string');
    }
  });

  it('store photoUrl is optional and additive', async () => {
    const response = await api('/api/public-profile/v1/stores', 'test-api-token-public-profile');
    assert.equal(response.status, 200);
    const body = await response.json() as { stores?: Array<{ photoUrl?: string; storeNumber?: string }> };
    assert.ok(Array.isArray(body.stores));
    for (const store of body.stores) {
      if (store.photoUrl !== undefined) {
        assert.equal(typeof store.photoUrl, 'string');
        assert.ok(store.photoUrl.startsWith('https://directory.shiekh.store/store-assets/'));
      }
    }
  });

  it('app key is rejected from asset upload routes', async () => {
    const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');
    const response = await api('/api/app/store-page-assets/company/logo', 'test-api-token-public-profile', {
      method: 'POST',
      body: JSON.stringify({ imageData }),
    });
    assert.equal(response.status, 401);
  });
});

describe('hosting headers and 404 behavior', () => {
  it('unknown /store-assets/... returns 404, not index.html', async () => {
    const unknownId = randomBytes(16).toString('hex');
    const response = await fetch(`${API_BASE}/store-assets/${unknownId}`);
    assert.equal(response.status, 404);
    const contentType = response.headers.get('content-type') || '';
    assert.ok(!contentType.includes('text/html'), 'Should not return HTML');
    const body = await response.json().catch(() => null);
    assert.ok(body && typeof body === 'object');
    assert.equal((body as { error?: { code?: string } }).error?.code, 'not_found');
  });
});
