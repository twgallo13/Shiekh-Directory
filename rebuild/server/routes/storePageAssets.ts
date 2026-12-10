import { Router, type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { randomBytes, createHash } from 'crypto';
import sharp, { type Sharp, type Metadata } from 'sharp';
import { getStorageClient } from '../firebase';
import type { AuthUser, AuditLogEntry } from '../../src/types';
import { HttpError } from '../storePage/httpError';

const BUCKET_NAME = process.env.STORE_PAGE_ASSETS_BUCKET || 'shiekh-directory-store-page-assets';
const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_OUTPUT_BYTES = 900 * 1024; // 900 KB (QR's limit)
const MIN_DIMENSION = 600;
const MAX_DIMENSION = 6000;
const MAX_OUTPUT_DIMENSION = 1600;
const UNDO_WINDOW_DAYS = 7;

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAGIC_NUMBERS: Array<{ bytes: number[]; type: string }> = [
  { bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], type: 'image/png' },
  { bytes: [0xFF, 0xD8, 0xFF], type: 'image/jpeg' },
  { bytes: [0x52, 0x49, 0x46, 0x46], type: 'image/webp' },
];

type AssetKind = 'logo' | 'defaultStoreImage' | 'storePhoto';
type AssetStatus = 'active' | 'retired';

interface AssetDoc {
  kind: AssetKind;
  locationId: string | null;
  storagePath: string;
  bytes: number;
  sha256: string;
  contentType: string;
  status: AssetStatus;
  uploadedBy: string;
  createdAt: string;
  retiredAt?: string;
  retiredBy?: string;
}

function errorBody(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({
    error: { code, message, requestId: res.locals.requestId },
  });
}

function detectMimeType(buffer: Buffer): string | null {
  for (const { bytes, type } of MAGIC_NUMBERS) {
    if (bytes.every((b, i) => buffer[i] === b)) {
      if (type === 'image/webp') {
        if (buffer.length >= 12 && buffer.slice(8, 12).toString('ascii') === 'WEBP') {
          return type;
        }
        return null;
      }
      return type;
    }
  }
  return null;
}

async function validateAndProcessImage(
  buffer: Buffer,
  kind: AssetKind,
): Promise<{ output: Buffer; contentType: string } | { error: string }> {
  if (buffer.length === 0) {
    return { error: "This isn't a supported image. Use a PNG, JPG or WebP." };
  }

  const maxBytes = kind === 'logo' ? MAX_LOGO_BYTES : MAX_PHOTO_BYTES;
  if (buffer.length > maxBytes) {
    const mb = kind === 'logo' ? '2 MB' : '5 MB';
    return { error: `This file is too big. Choose one under ${mb}.` };
  }

  const detectedType = detectMimeType(buffer);
  if (!detectedType || !ALLOWED_MIME_TYPES.has(detectedType)) {
    return { error: "This isn't a supported image. Use a PNG, JPG or WebP." };
  }

  let image: Sharp;
  let metadata: Metadata;
  try {
    image = sharp(buffer, { limitInputPixels: MAX_DIMENSION * MAX_DIMENSION });
    metadata = await image.metadata();
  } catch {
    return { error: "This isn't a supported image. Use a PNG, JPG or WebP." };
  }

  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;

  if (width < MIN_DIMENSION || height < MIN_DIMENSION) {
    return { error: `Image must be at least ${MIN_DIMENSION}×${MIN_DIMENSION} pixels.` };
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    return { error: `Image must be at most ${MAX_DIMENSION}×${MAX_DIMENSION} pixels.` };
  }

  if (metadata.pages && metadata.pages > 1) {
    return { error: "Animated images are not supported. Use a still PNG, JPG or WebP." };
  }

  const needsResize = width > MAX_OUTPUT_DIMENSION || height > MAX_OUTPUT_DIMENSION;
  let processed = image.rotate();

  if (needsResize) {
    processed = processed.resize(MAX_OUTPUT_DIMENSION, MAX_OUTPUT_DIMENSION, {
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  for (let quality = 85; quality >= 20; quality -= 5) {
    const output = await processed
      .webp({ quality, effort: 6 })
      .toBuffer();

    if (output.length <= MAX_OUTPUT_BYTES) {
      return { output, contentType: 'image/webp' };
    }
  }

  for (let quality = 85; quality >= 20; quality -= 5) {
    const output = await processed
      .png({ compressionLevel: 9, effort: 10 })
      .toBuffer();

    if (output.length <= MAX_OUTPUT_BYTES) {
      return { output, contentType: 'image/png' };
    }
  }

  return { error: 'This image is too large after shrinking. Choose a simpler or smaller image.' };
}

function generateAssetId(): string {
  return randomBytes(16).toString('hex');
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function auditEntry(
  authUser: AuthUser,
  entityId: string,
  entityName: string,
  action: AuditLogEntry['action'],
  changes: AuditLogEntry['changes'],
  previousVersion: number,
  newVersion: number,
): Omit<AuditLogEntry, 'id'> & { id: string } {
  return {
    id: '',
    timestamp: new Date().toISOString(),
    userId: authUser.uid,
    userEmail: authUser.email,
    userRole: authUser.role,
    action,
    entityType: 'store-page',
    entityId,
    entityName,
    changes,
    previousVersion,
    newVersion,
  };
}

async function uploadAsset(
  db: Firestore,
  authUser: AuthUser,
  kind: AssetKind,
  locationId: string | null,
  buffer: Buffer,
  entityName: string,
): Promise<{ assetId: string; publicUrl: string }> {
  const processed = await validateAndProcessImage(buffer, kind);
  if ('error' in processed) {
    throw new HttpError(400, 'invalid_image', processed.error);
  }

  const assetId = generateAssetId();
  const hash = sha256(processed.output);
  const extension = processed.contentType === 'image/png' ? 'png' : 'webp';
  const prefix = locationId ? `stores/${locationId}` : 'company';
  const storagePath = `${prefix}/${assetId}.${extension}`;

  const storage = getStorageClient();
  const bucket = storage.bucket(BUCKET_NAME);
  const file = bucket.file(storagePath);

  await file.save(processed.output, {
    contentType: processed.contentType,
    metadata: {
      cacheControl: 'public, max-age=31536000, immutable',
      contentDisposition: 'inline',
    },
  });

  const now = new Date().toISOString();
  const assetDoc: AssetDoc = {
    kind,
    locationId,
    storagePath,
    bytes: processed.output.length,
    sha256: hash,
    contentType: processed.contentType,
    status: 'active',
    uploadedBy: authUser.uid,
    createdAt: now,
  };

  await db.collection('storePageAssets').doc(assetId).set(assetDoc);

  const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

  const auditRef = db.collection('auditLog').doc();
  const entry = auditEntry(authUser, locationId || 'defaults', entityName, 'update', [
    { field: kind === 'logo' ? 'brand.logoAssetId' : kind === 'defaultStoreImage' ? 'defaultStoreImageAssetId' : 'photoAssetId', oldValue: null, newValue: assetId },
  ], 0, 1);
  await db.collection('auditLog').doc(auditRef.id).set({ ...entry, id: auditRef.id });

  return { assetId, publicUrl };
}

async function retireAsset(
  db: Firestore,
  assetId: string,
  authUser: AuthUser,
): Promise<void> {
  const now = new Date().toISOString();
  await db.collection('storePageAssets').doc(assetId).update({
    status: 'retired',
    retiredAt: now,
    retiredBy: authUser.uid,
  });
}

export function createStorePageAssetsRouter(db: Firestore): Router {
  const router = Router();

  router.post('/company/logo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can upload the company logo');
      }

      const rawBuffer = typeof req.body === 'string'
        ? Buffer.from(req.body, 'base64')
        : Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(JSON.stringify(req.body));

      const buffer = req.body?.imageData
        ? Buffer.from(req.body.imageData, 'base64')
        : rawBuffer;

      const result = await db.runTransaction(async (tx) => {
        const defaultsRef = db.collection('settings').doc('storePageDefaults');
        const snap = await tx.get(defaultsRef);
        const data = snap.data() ?? {};
        const oldLogoAssetId = data.brand?.logoAssetId ?? null;
        const currentVersion = typeof data.version === 'number' ? data.version : 0;
        const nextVersion = currentVersion + 1;

        const { assetId, publicUrl } = await uploadAsset(
          db,
          authUser,
          'logo',
          null,
          buffer,
          'Company logo',
        );

        const now = new Date().toISOString();
        const brand = { ...(data.brand || {}), logoAssetId: assetId };
        tx.set(defaultsRef, {
          ...data,
          brand,
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
        }, { merge: true });

        if (oldLogoAssetId) {
          await retireAsset(db, oldLogoAssetId, authUser);
        }

        return { assetId, publicUrl, version: nextVersion };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Upload company logo error:', error);
      return errorBody(res, 500, 'upload_error', 'Failed to upload the company logo');
    }
  });

  router.post('/company/default-image', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can upload the default store image');
      }

      const buffer = req.body?.imageData
        ? Buffer.from(req.body.imageData, 'base64')
        : Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);

      const result = await db.runTransaction(async (tx) => {
        const defaultsRef = db.collection('settings').doc('storePageDefaults');
        const snap = await tx.get(defaultsRef);
        const data = snap.data() ?? {};
        const oldAssetId = data.defaultStoreImageAssetId ?? null;
        const currentVersion = typeof data.version === 'number' ? data.version : 0;
        const nextVersion = currentVersion + 1;

        const { assetId, publicUrl } = await uploadAsset(
          db,
          authUser,
          'defaultStoreImage',
          null,
          buffer,
          'Default store image',
        );

        const now = new Date().toISOString();
        tx.set(defaultsRef, {
          ...data,
          defaultStoreImageAssetId: assetId,
          defaultStoreImageUrl: publicUrl,
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
        }, { merge: true });

        if (oldAssetId) {
          await retireAsset(db, oldAssetId, authUser);
        }

        return { assetId, publicUrl, version: nextVersion };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Upload default store image error:', error);
      return errorBody(res, 500, 'upload_error', 'Failed to upload the default store image');
    }
  });

  router.post('/stores/:locationId/photo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin' && authUser.role !== 'Steward') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin or Steward can upload a store photo');
      }

      const { locationId } = req.params;

      const locationSnap = await db.collection('locations').doc(locationId).get();
      if (!locationSnap.exists) {
        return errorBody(res, 404, 'not_found', 'Location not found');
      }
      const location = locationSnap.data();

      const buffer = req.body?.imageData
        ? Buffer.from(req.body.imageData, 'base64')
        : Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);

      const result = await db.runTransaction(async (tx) => {
        const pageRef = db.collection('storePages').doc(locationId);
        const pageSnap = await tx.get(pageRef);
        const pageData = pageSnap.data() ?? {};
        const oldAssetId = pageData.photoAssetId ?? null;
        const currentVersion = typeof pageData.version === 'number' ? pageData.version : 0;
        const nextVersion = currentVersion + 1;

        const { assetId, publicUrl } = await uploadAsset(
          db,
          authUser,
          'storePhoto',
          locationId,
          buffer,
          `Store ${location?.storeNumber ?? locationId} photo`,
        );

        const now = new Date().toISOString();
        if (!pageSnap.exists) {
          tx.create(pageRef, {
            reviewUrl: null,
            websiteUrl: null,
            magentoStoreId: null,
            pageEnabled: false,
            photoAssetId: assetId,
            photoUrl: publicUrl,
            version: nextVersion,
            createdAt: now,
            updatedAt: now,
            updatedBy: authUser.uid,
          });
        } else {
          tx.update(pageRef, {
            photoAssetId: assetId,
            photoUrl: publicUrl,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          });
        }

        if (oldAssetId) {
          await retireAsset(db, oldAssetId, authUser);
        }

        return { assetId, publicUrl, version: nextVersion };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Upload store photo error:', error);
      return errorBody(res, 500, 'upload_error', 'Failed to upload the store photo');
    }
  });

  router.delete('/stores/:locationId/photo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin' && authUser.role !== 'Steward') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin or Steward can remove a store photo');
      }

      const { locationId } = req.params;
      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      }

      const result = await db.runTransaction(async (tx) => {
        const pageRef = db.collection('storePages').doc(locationId);
        const pageSnap = await tx.get(pageRef);
        if (!pageSnap.exists) {
          throw new HttpError(404, 'not_found', 'Store page not found');
        }

        const pageData = pageSnap.data()!;
        const currentVersion = typeof pageData.version === 'number' ? pageData.version : 0;
        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict', 'This store landing page was updated. Reload and try again.');
        }

        const oldAssetId = pageData.photoAssetId ?? null;
        if (!oldAssetId) {
          return { removed: false, version: currentVersion };
        }

        const nextVersion = currentVersion + 1;
        const now = new Date().toISOString();

        tx.update(pageRef, {
          photoAssetId: null,
          photoUrl: null,
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
        });

        await retireAsset(db, oldAssetId, authUser);

        const locationSnap = await db.collection('locations').doc(locationId).get();
        const storeNumber = locationSnap.data()?.storeNumber ?? locationId;

        const auditRef = db.collection('auditLog').doc();
        const entry = auditEntry(authUser, locationId, `Store ${storeNumber} photo`, 'update', [
          { field: 'photoAssetId', oldValue: oldAssetId, newValue: null },
        ], currentVersion, nextVersion);
        tx.set(auditRef, { ...entry, id: auditRef.id });

        return { removed: true, version: nextVersion };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Remove store photo error:', error);
      return errorBody(res, 500, 'remove_error', 'Failed to remove the store photo');
    }
  });

  router.post('/undo/:assetId', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can undo image changes');
      }

      const { assetId } = req.params;

      const assetSnap = await db.collection('storePageAssets').doc(assetId).get();
      if (!assetSnap.exists) {
        return errorBody(res, 404, 'not_found', 'Asset not found');
      }

      const asset = assetSnap.data() as AssetDoc;
      if (asset.status !== 'retired') {
        return errorBody(res, 400, 'not_retired', 'This asset is not retired');
      }

      if (!asset.retiredAt) {
        return errorBody(res, 400, 'no_retired_at', 'This asset has no retirement timestamp');
      }

      const retiredAt = new Date(asset.retiredAt);
      const windowEnd = new Date(retiredAt.getTime() + UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      if (new Date() > windowEnd) {
        return errorBody(res, 400, 'undo_expired', 'The undo window has expired (7 days)');
      }

      const now = new Date().toISOString();
      await db.collection('storePageAssets').doc(assetId).update({
        status: 'active',
        retiredAt: null,
        retiredBy: null,
      });

      const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

      const auditRef = db.collection('auditLog').doc();
      const entry = auditEntry(authUser, assetId, 'Asset undo', 'update', [
        { field: 'status', oldValue: 'retired', newValue: 'active' },
      ], 0, 1);
      await db.collection('auditLog').doc(auditRef.id).set({ ...entry, id: auditRef.id, timestamp: now });

      return res.json({ data: { assetId, publicUrl, status: 'active' } });
    } catch (error) {
      console.error('Undo asset error:', error);
      return errorBody(res, 500, 'undo_error', 'Failed to undo the asset change');
    }
  });

  return router;
}

export async function serveStoreAsset(
  db: Firestore,
  assetId: string,
  res: Response,
): Promise<void> {
  if (!/^[a-f0-9]{32}$/.test(assetId)) {
    res.status(404).json({ error: { code: 'not_found', message: 'Asset not found' } });
    return;
  }

  const assetSnap = await db.collection('storePageAssets').doc(assetId).get();
  if (!assetSnap.exists) {
    res.status(404).json({ error: { code: 'not_found', message: 'Asset not found' } });
    return;
  }

  const asset = assetSnap.data() as AssetDoc;
  if (asset.status !== 'active') {
    res.status(404).json({ error: { code: 'not_found', message: 'Asset not found' } });
    return;
  }

  const storage = getStorageClient();
  const bucket = storage.bucket(BUCKET_NAME);
  const file = bucket.file(asset.storagePath);

  const [exists] = await file.exists();
  if (!exists) {
    res.status(404).json({ error: { code: 'not_found', message: 'Asset not found' } });
    return;
  }

  res.setHeader('Content-Type', asset.contentType);
  res.setHeader('Content-Length', asset.bytes.toString());
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');

  const readStream = file.createReadStream();
  readStream.pipe(res);
}

export async function runAssetCleanupDryRun(db: Firestore): Promise<{
  checked: number;
  eligible: number;
  referenced: number;
  wouldDelete: number;
}> {
  const cutoff = new Date(Date.now() - UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const retiredSnap = await db.collection('storePageAssets')
    .where('status', '==', 'retired')
    .where('retiredAt', '<', cutoff)
    .get();

  let checked = retiredSnap.size;
  let eligible = 0;
  let referenced = 0;
  let wouldDelete = 0;

  for (const doc of retiredSnap.docs) {
    const asset = doc.data() as AssetDoc;
    const assetId = doc.id;
    eligible++;

    const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
    const defaults = defaultsSnap.data() ?? {};
    if (defaults.brand?.logoAssetId === assetId || defaults.defaultStoreImageAssetId === assetId) {
      referenced++;
      console.log(`[cleanup dry run] Asset ${assetId} still referenced by company defaults`);
      continue;
    }

    if (asset.locationId) {
      const pageSnap = await db.collection('storePages').doc(asset.locationId).get();
      if (pageSnap.exists && pageSnap.data()?.photoAssetId === assetId) {
        referenced++;
        console.log(`[cleanup dry run] Asset ${assetId} still referenced by store ${asset.locationId}`);
        continue;
      }
    }

    wouldDelete++;
    console.log(`[cleanup dry run] Would delete asset ${assetId} (retired at ${asset.retiredAt})`);
  }

  console.log(`[cleanup dry run] Summary: checked=${checked}, eligible=${eligible}, referenced=${referenced}, wouldDelete=${wouldDelete}`);

  return { checked, eligible, referenced, wouldDelete };
}

export async function getActiveLogoUrl(db: Firestore): Promise<string | null> {
  const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
  const data = defaultsSnap.data();
  const logoAssetId = data?.brand?.logoAssetId;
  if (!logoAssetId || typeof logoAssetId !== 'string') return null;

  const assetSnap = await db.collection('storePageAssets').doc(logoAssetId).get();
  if (!assetSnap.exists) return null;

  const asset = assetSnap.data() as AssetDoc;
  if (asset.status !== 'active') return null;

  return `https://directory.shiekh.store/store-assets/${logoAssetId}`;
}

export async function getActivePhotoUrl(db: Firestore, photoAssetId: string | null | undefined): Promise<string | null> {
  if (!photoAssetId || typeof photoAssetId !== 'string') return null;

  const assetSnap = await db.collection('storePageAssets').doc(photoAssetId).get();
  if (!assetSnap.exists) return null;

  const asset = assetSnap.data() as AssetDoc;
  if (asset.status !== 'active') return null;

  return `https://directory.shiekh.store/store-assets/${photoAssetId}`;
}
