import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { getTestDb, seedTestLocation, seedTestUsers, seedTestHierarchy } from './testHelpers';
import { API_BASE, api } from './storePageHttp';
import { randomBytes } from 'crypto';
import { detectMimeType } from '../server/routes/storePageAssets';
import sharp from 'sharp';

async function createMinimalPng(): Promise<Buffer> {
  const rawPixels = Buffer.alloc(600 * 600 * 3, 128);
  return await sharp(rawPixels, { raw: { width: 600, height: 600, channels: 3 } })
    .png()
    .toBuffer();
}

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

  describe('role matrix', () => {
    it('logo upload requires Admin', async () => {
      const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

      for (const [name, token] of [
        ['viewer', 'test-token-viewer'],
        ['steward', 'test-token-steward'],
        ['leader', 'test-token-leader'],
      ] as Array<[string, string]>) {
        const response = await api('/api/app/store-page-assets/company/logo', token, {
          method: 'POST',
          body: JSON.stringify({ imageData, expectedVersion: 0 }),
        });
        assert.equal(response.status, 403, `${name} should be rejected`);
      }
    });

    it('default store image upload requires Admin', async () => {
      const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

      for (const [name, token] of [
        ['viewer', 'test-token-viewer'],
        ['steward', 'test-token-steward'],
        ['leader', 'test-token-leader'],
      ] as Array<[string, string]>) {
        const response = await api('/api/app/store-page-assets/company/default-image', token, {
          method: 'POST',
          body: JSON.stringify({ imageData, expectedVersion: 0 }),
        });
        assert.equal(response.status, 403, `${name} should be rejected`);
      }
    });

    it('store photo upload requires Admin or Steward', async () => {
      const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');

      for (const [name, token] of [
        ['viewer', 'test-token-viewer'],
        ['leader', 'test-token-leader'],
      ] as Array<[string, string]>) {
        const response = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, token, {
          method: 'POST',
          body: JSON.stringify({ imageData, expectedVersion: 0 }),
        });
        assert.equal(response.status, 403, `${name} should be rejected`);
      }
    });

    it('Store role is rejected from photo upload', async () => {
      const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');
      const response = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-store', {
        method: 'POST',
        body: JSON.stringify({ imageData, expectedVersion: 0 }),
      });
      assert.equal(response.status, 403);
    });

    it('app key is rejected from asset upload routes', async () => {
      const imageData = Buffer.from([0x89, 0x50, 0x4E, 0x47]).toString('base64');
      const response = await api('/api/app/store-page-assets/company/logo', 'test-api-token-public-profile', {
        method: 'POST',
        body: JSON.stringify({ imageData, expectedVersion: 0 }),
      });
      assert.equal(response.status, 401);
    });
  });

  describe('public serving', () => {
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
  });

  describe('file type validation (unit tests)', () => {
    it('detectMimeType rejects SVG files', () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">');
      assert.equal(detectMimeType(svg), null, 'SVG should be rejected');
    });

    it('detectMimeType rejects GIF files', () => {
      const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
      assert.equal(detectMimeType(gif), null, 'GIF should be rejected');
    });

    it('detectMimeType rejects PDF files', () => {
      const pdf = Buffer.from('%PDF-1.4 test');
      assert.equal(detectMimeType(pdf), null, 'PDF should be rejected');
    });

    it('detectMimeType rejects HTML files', () => {
      const html = Buffer.from('<!DOCTYPE html><html>');
      assert.equal(detectMimeType(html), null, 'HTML should be rejected');
    });

    it('detectMimeType accepts PNG files', () => {
      const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ...Array(100).fill(0)]);
      assert.equal(detectMimeType(png), 'image/png');
    });

    it('detectMimeType accepts JPEG files', () => {
      const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, ...Array(100).fill(0)]);
      assert.equal(detectMimeType(jpeg), 'image/jpeg');
    });

    it('detectMimeType accepts WebP files', () => {
      const webpHeader = Buffer.from('RIFF');
      const size = Buffer.alloc(4);
      const webpMarker = Buffer.from('WEBP');
      const webp = Buffer.concat([webpHeader, size, webpMarker, Buffer.alloc(100)]);
      assert.equal(detectMimeType(webp), 'image/webp');
    });

    it('detectMimeType returns null for unknown formats', () => {
      const random = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
      assert.equal(detectMimeType(random), null);
    });
  });

  describe('cleanup dry run', () => {
    it('logs but does not delete retired assets past the 7-day window', async () => {
      const db = getTestDb();
      const oldRetiredId = randomBytes(16).toString('hex');
      const cutoff = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      await db.collection('storePageAssets').doc(oldRetiredId).set({
        kind: 'storePhoto',
        locationId: storeId,
        storagePath: `stores/${storeId}/${oldRetiredId}.webp`,
        bytes: 1000,
        sha256: 'old123',
        contentType: 'image/webp',
        status: 'retired',
        uploadedBy: 'admin',
        createdAt: cutoff,
        retiredAt: cutoff,
      });

      const beforeDoc = await db.collection('storePageAssets').doc(oldRetiredId).get();
      assert.equal(beforeDoc.exists, true, 'asset should exist before cleanup');
      assert.equal(beforeDoc.data()?.status, 'retired');

      const response = await api('/api/app/store-page-assets/cleanup', 'test-token-admin', {
        method: 'POST',
      });
      assert.equal(response.status, 200);
      const body = await response.json() as { data?: { dryRun?: boolean; eligible?: number; deleted?: number } };
      assert.equal(body.data?.dryRun, true, 'cleanup should be dry-run only');
      assert.equal(body.data?.deleted, 0, 'dry-run should not delete anything');
      assert.ok(typeof body.data?.eligible === 'number', 'should report eligible count');

      const afterDoc = await db.collection('storePageAssets').doc(oldRetiredId).get();
      assert.equal(afterDoc.exists, true, 'asset should still exist after dry-run cleanup');
      assert.equal(afterDoc.data()?.status, 'retired', 'status should be unchanged');
    });
  });

  describe('feed compatibility', () => {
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
  });

  describe('version conflict handling', () => {
    it('rejects photo upload with wrong expectedVersion', async () => {
      const db = getTestDb();
      const pageRef = db.collection('storePages').doc(storeId);
      await pageRef.set({
        locationId: storeId,
        enabled: false,
        version: 5,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }, { merge: true });

      const minimalPng = await createMinimalPng();
      const pngData = minimalPng.toString('base64');

      const response = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
        method: 'POST',
        body: JSON.stringify({ imageData: pngData, expectedVersion: 3 }),
      });
      assert.equal(response.status, 409);
      const body = await response.json() as { error?: { code?: string; message?: string } };
      assert.equal(body.error?.code, 'version_conflict');
      assert.ok(body.error?.message?.includes('Someone else saved first'), 'message should guide user');
      assert.ok(body.error?.message?.includes('Copy anything you typed'), 'message should suggest copying');
    });

    it('rejects upload when expectedVersion is missing', async () => {
      const pngData = Buffer.from([
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        ...Array(100).fill(0),
      ]).toString('base64');

      const response = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
        method: 'POST',
        body: JSON.stringify({ imageData: pngData }),
      });
      assert.equal(response.status, 400);
      const body = await response.json() as { error?: { code?: string } };
      assert.equal(body.error?.code, 'missing_expected_version');
    });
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

describe('end-to-end image upload', { skip: !process.env.STORE_PAGE_ASSETS_BUCKET }, () => {
  const suffix = `e2e${Date.now().toString(36)}`;
  let storeId = '';

  before(async () => {
    await seedTestUsers();
    const hierarchy = await seedTestHierarchy(suffix);
    storeId = await seedTestLocation({
      storeNumber: `92${suffix.slice(-4)}`,
      name: 'E2E Upload Store',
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
  });

  it('uploads store photo and serves it via /store-assets/', async () => {
    const minimalPng = await createMinimalPng();
    const imageData = minimalPng.toString('base64');

    const uploadResponse = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData, expectedVersion: 1 }),
    });

    assert.equal(uploadResponse.status, 200, 'upload should succeed');
    const uploadBody = await uploadResponse.json() as { data?: { assetId?: string } };
    assert.ok(uploadBody.data?.assetId, 'should return asset ID');

    const serveResponse = await fetch(`${API_BASE}/store-assets/${uploadBody.data.assetId}`);
    assert.equal(serveResponse.status, 200, 'asset should be serveable');
    const contentType = serveResponse.headers.get('content-type');
    assert.ok(contentType?.startsWith('image/'), 'should serve as image');
  });

  it('replaces photo and retires old asset', async () => {
    const db = getTestDb();
    const pageDoc = await db.collection('storePages').doc(storeId).get();
    const currentVersion = pageDoc.data()?.version || 1;
    const oldPhotoId = pageDoc.data()?.photoAssetId;

    const minimalPng = await createMinimalPng();
    const imageData = minimalPng.toString('base64');

    const uploadResponse = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData, expectedVersion: currentVersion }),
    });

    assert.equal(uploadResponse.status, 200);
    const body = await uploadResponse.json() as { data?: { assetId?: string } };
    assert.ok(body.data?.assetId);
    assert.notEqual(body.data?.assetId, oldPhotoId, 'should create new asset');

    if (oldPhotoId) {
      const oldAssetDoc = await db.collection('storePageAssets').doc(oldPhotoId).get();
      assert.equal(oldAssetDoc.data()?.status, 'retired', 'old asset should be retired');
    }
  });

  it('rejects dangerous file types on actual upload attempt', async () => {
    const db = getTestDb();
    const pageDoc = await db.collection('storePages').doc(storeId).get();
    const currentVersion = pageDoc.data()?.version || 1;

    const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const uploadResponse = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData: svgData, expectedVersion: currentVersion }),
    });

    assert.equal(uploadResponse.status, 400);
    const body = await uploadResponse.json() as { error?: { code?: string } };
    assert.equal(body.error?.code, 'invalid_image');
  });

  it('undo restores the pointer to the old asset', async () => {
    const db = getTestDb();

    const pageDoc1 = await db.collection('storePages').doc(storeId).get();
    const version1 = pageDoc1.data()?.version || 1;
    const firstAssetId = pageDoc1.data()?.photoAssetId;
    assert.ok(firstAssetId, 'should have a photo from previous test');

    const minimalPng = await createMinimalPng();
    const imageData = minimalPng.toString('base64');

    const uploadResponse = await api(`/api/app/store-page-assets/stores/${storeId}/photo`, 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData, expectedVersion: version1 }),
    });
    assert.equal(uploadResponse.status, 200);
    const uploadBody = await uploadResponse.json() as { data?: { assetId?: string; version?: number } };
    const secondAssetId = uploadBody.data?.assetId;
    assert.ok(secondAssetId);
    assert.notEqual(secondAssetId, firstAssetId);

    const undoResponse = await api(`/api/app/store-page-assets/undo/${firstAssetId}`, 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: uploadBody.data?.version }),
    });
    assert.equal(undoResponse.status, 200);

    const pageDoc2 = await db.collection('storePages').doc(storeId).get();
    assert.equal(pageDoc2.data()?.photoAssetId, firstAssetId, 'should restore old asset pointer');

    const firstAssetDoc = await db.collection('storePageAssets').doc(firstAssetId).get();
    assert.equal(firstAssetDoc.data()?.status, 'active', 'old asset should be active again');
  });

  it('admin reload returns logoUrl after upload', async () => {
    const db = getTestDb();
    const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
    const version = defaultsSnap.data()?.version || 0;

    const minimalPng = await createMinimalPng();
    const imageData = minimalPng.toString('base64');

    const uploadResponse = await api('/api/app/store-page-assets/company/logo', 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData, expectedVersion: version }),
    });
    assert.equal(uploadResponse.status, 200);
    const uploadBody = await uploadResponse.json() as { data?: { assetId?: string } };
    assert.ok(uploadBody.data?.assetId);

    const reloadResponse = await api('/api/app/admin/store-page-defaults', 'test-token-admin');
    assert.equal(reloadResponse.status, 200);
    const reloadBody = await reloadResponse.json() as { data?: { logoUrl?: string } };
    assert.ok(reloadBody.data?.logoUrl, 'logoUrl should be present');
    assert.ok(reloadBody.data.logoUrl.includes(uploadBody.data.assetId!), 'logoUrl should contain asset ID');
  });

  it('admin reload returns defaultStoreImageAssetUrl after upload', async () => {
    const db = getTestDb();
    const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
    const version = defaultsSnap.data()?.version || 0;

    const minimalPng = await createMinimalPng();
    const imageData = minimalPng.toString('base64');

    const uploadResponse = await api('/api/app/store-page-assets/company/default-image', 'test-token-admin', {
      method: 'POST',
      body: JSON.stringify({ imageData, expectedVersion: version }),
    });
    assert.equal(uploadResponse.status, 200);
    const uploadBody = await uploadResponse.json() as { data?: { assetId?: string } };
    assert.ok(uploadBody.data?.assetId);

    const reloadResponse = await api('/api/app/admin/store-page-defaults', 'test-token-admin');
    assert.equal(reloadResponse.status, 200);
    const reloadBody = await reloadResponse.json() as { data?: { defaultStoreImageAssetUrl?: string } };
    assert.ok(reloadBody.data?.defaultStoreImageAssetUrl, 'defaultStoreImageAssetUrl should be present');
    assert.ok(reloadBody.data.defaultStoreImageAssetUrl.includes(uploadBody.data.assetId!), 'URL should contain asset ID');
  });

  it('feed publishes uploaded default image', async () => {
    const feedResponse = await api('/api/public-profile/v1/stores', 'test-api-token-public-profile');
    assert.equal(feedResponse.status, 200);
    const feedBody = await feedResponse.json() as { defaultStoreImageUrl?: string };
    assert.ok(feedBody.defaultStoreImageUrl, 'feed should include defaultStoreImageUrl');
    assert.ok(feedBody.defaultStoreImageUrl.includes('directory.shiekh.store/store-assets/'), 'should be an uploaded asset URL');
  });
});
