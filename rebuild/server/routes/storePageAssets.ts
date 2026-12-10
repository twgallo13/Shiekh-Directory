import { Router, type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { randomBytes, createHash } from 'crypto';
import sharp, { type Sharp, type Metadata } from 'sharp';
import { getStorageClient } from '../firebase';
import type { AuthUser, AuditLogEntry } from '../../src/types';
import { HttpError } from '../storePage/httpError';

const BUCKET_NAME = process.env.STORE_PAGE_ASSETS_BUCKET;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 900 * 1024;
const MIN_DIMENSION = 600;
const MAX_DIMENSION = 6000;
const MAX_OUTPUT_DIMENSION = 1600;
const UNDO_WINDOW_DAYS = 7;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX_UPLOADS = 20;
const MAX_BASE64_BODY_BYTES = 7 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAGIC_NUMBERS: Array<{ bytes: number[]; type: string }> = [
  { bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], type: 'image/png' },
  { bytes: [0xFF, 0xD8, 0xFF], type: 'image/jpeg' },
  { bytes: [0x52, 0x49, 0x46, 0x46], type: 'image/webp' },
];

const DANGEROUS_SIGNATURES: Array<{ bytes: number[]; name: string }> = [
  { bytes: [0x47, 0x49, 0x46, 0x38], name: 'GIF' },
  { bytes: [0x25, 0x50, 0x44, 0x46], name: 'PDF' },
  { bytes: [0x3C, 0x3F, 0x78, 0x6D, 0x6C], name: 'XML' },
  { bytes: [0x3C, 0x21, 0x44, 0x4F, 0x43], name: 'HTML DOCTYPE' },
  { bytes: [0x3C, 0x68, 0x74, 0x6D, 0x6C], name: 'HTML' },
  { bytes: [0x3C, 0x73, 0x76, 0x67], name: 'SVG' },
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

function checkBucketConfig(): void {
  if (!BUCKET_NAME) {
    throw new HttpError(500, 'storage_not_configured',
      'Storage is not configured. Set STORE_PAGE_ASSETS_BUCKET in the environment.');
  }
}

export function detectMimeType(buffer: Buffer): string | null {
  for (const { bytes, name } of DANGEROUS_SIGNATURES) {
    if (bytes.every((b, i) => buffer[i] === b)) {
      console.warn(`[storePageAssets] Rejected dangerous file type: ${name}`);
      return null;
    }
  }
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

async function checkRateLimit(db: Firestore, userId: string): Promise<void> {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const rateLimitRef = db.collection('storePageAssetRateLimits').doc(userId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateLimitRef);
    const data = snap.data() ?? { uploads: [] };
    const uploads = (data.uploads as number[] || []).filter((t) => t > windowStart);

    if (uploads.length >= RATE_LIMIT_MAX_UPLOADS) {
      throw new HttpError(429, 'rate_limit_exceeded',
        'Too many upload attempts. Try again in an hour.');
    }

    uploads.push(now);
    tx.set(rateLimitRef, { uploads, updatedAt: new Date().toISOString() });
  });
}

function parseImageData(req: Request, kind: AssetKind): Buffer {
  const imageData = req.body?.imageData;
  if (!imageData || typeof imageData !== 'string') {
    throw new HttpError(400, 'invalid_request', 'No image data provided.');
  }

  if (imageData.length > MAX_BASE64_BODY_BYTES) {
    const maxMb = kind === 'logo' ? '2 MB' : '5 MB';
    throw new HttpError(413, 'payload_too_large', `This file is too big. Choose one under ${maxMb}.`);
  }

  const buffer = Buffer.from(imageData, 'base64');
  const maxBytes = kind === 'logo' ? MAX_LOGO_BYTES : MAX_PHOTO_BYTES;
  if (buffer.length > maxBytes) {
    const maxMb = kind === 'logo' ? '2 MB' : '5 MB';
    throw new HttpError(413, 'payload_too_large', `This file is too big. Choose one under ${maxMb}.`);
  }

  return buffer;
}

async function validateAndProcessImage(
  buffer: Buffer,
  _kind: AssetKind,
): Promise<{ output: Buffer; contentType: string }> {
  if (buffer.length === 0) {
    throw new HttpError(400, 'invalid_image', "This isn't a supported image. Use a PNG, JPG or WebP.");
  }

  const detectedType = detectMimeType(buffer);
  if (!detectedType || !ALLOWED_MIME_TYPES.has(detectedType)) {
    throw new HttpError(400, 'invalid_image', "This isn't a supported image. Use a PNG, JPG or WebP.");
  }

  let image: Sharp;
  let metadata: Metadata;
  try {
    image = sharp(buffer, { limitInputPixels: MAX_DIMENSION * MAX_DIMENSION });
    metadata = await image.metadata();
  } catch {
    throw new HttpError(400, 'invalid_image', "This isn't a supported image. Use a PNG, JPG or WebP.");
  }

  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;

  if (width < MIN_DIMENSION || height < MIN_DIMENSION) {
    throw new HttpError(400, 'invalid_image', `Image must be at least ${MIN_DIMENSION}×${MIN_DIMENSION} pixels.`);
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new HttpError(400, 'invalid_image', `Image must be at most ${MAX_DIMENSION}×${MAX_DIMENSION} pixels.`);
  }

  if (metadata.pages && metadata.pages > 1) {
    throw new HttpError(400, 'invalid_image', "Animated images are not supported. Use a still PNG, JPG or WebP.");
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
    const output = await processed.clone().webp({ quality, effort: 6 }).toBuffer();
    if (output.length <= MAX_OUTPUT_BYTES) {
      return { output, contentType: 'image/webp' };
    }
  }

  for (let quality = 85; quality >= 20; quality -= 5) {
    const output = await processed.clone().png({ compressionLevel: 9 }).toBuffer();
    if (output.length <= MAX_OUTPUT_BYTES) {
      return { output, contentType: 'image/png' };
    }
  }

  throw new HttpError(400, 'invalid_image', 'This image is too large after shrinking. Choose a simpler or smaller image.');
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
): Omit<AuditLogEntry, 'id'> {
  return {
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

export function createStorePageAssetsRouter(db: Firestore): Router {
  const router = Router();

  router.post('/company/logo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can upload the company logo');
      }

      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
      }

      const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
      const currentData = defaultsSnap.data() ?? {};
      const currentVersion = typeof currentData.version === 'number' ? currentData.version : 0;
      if (currentVersion !== expectedVersion) {
        throw new HttpError(409, 'version_conflict',
          "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
      }

      checkBucketConfig();

      await checkRateLimit(db, authUser.uid);

      const buffer = parseImageData(req, 'logo');
      const { output, contentType } = await validateAndProcessImage(buffer, 'logo');

      const assetId = generateAssetId();
      const hash = sha256(output);
      const extension = contentType === 'image/png' ? 'png' : 'webp';
      const storagePath = `company/${assetId}.${extension}`;
      const now = new Date().toISOString();
      const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

      const storage = getStorageClient();
      const bucket = storage.bucket(BUCKET_NAME!);
      const file = bucket.file(storagePath);
      await file.save(output, {
        contentType,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
          contentDisposition: 'inline',
        },
      });

      let result;
      try {
        result = await db.runTransaction(async (tx) => {
          const defaultsRef = db.collection('settings').doc('storePageDefaults');
          const snap = await tx.get(defaultsRef);
          const data = snap.data() ?? {};
          const currentVersion = typeof data.version === 'number' ? data.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const oldLogoAssetId = data.brand?.logoAssetId ?? null;
          const nextVersion = currentVersion + 1;

          const assetDoc: AssetDoc = {
            kind: 'logo',
            locationId: null,
            storagePath,
            bytes: output.length,
            sha256: hash,
            contentType,
            status: 'active',
            uploadedBy: authUser.uid,
            createdAt: now,
          };
          tx.set(db.collection('storePageAssets').doc(assetId), assetDoc);

          if (oldLogoAssetId) {
            tx.update(db.collection('storePageAssets').doc(oldLogoAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const brand = { ...(data.brand || {}), logoAssetId: assetId };
          const lastChange = {
            fields: ['brand.logoAssetId'],
            oldValues: { 'brand.logoAssetId': oldLogoAssetId },
            newVersion: nextVersion,
            by: authUser.uid,
            at: now,
          };
          tx.set(defaultsRef, {
            ...data,
            brand,
            lastChange,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          }, { merge: true });

          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, 'defaults', 'Company logo', 'update', [
            { field: 'brand.logoAssetId', oldValue: oldLogoAssetId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, version: nextVersion, oldLogoAssetId };
        });
      } catch (txError) {
        try {
          await file.delete();
        } catch (deleteError) {
          console.error('Failed to delete orphaned file after transaction failure:', deleteError);
        }
        throw txError;
      }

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

      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
      }

      const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
      const currentData = defaultsSnap.data() ?? {};
      const currentVersion = typeof currentData.version === 'number' ? currentData.version : 0;
      if (currentVersion !== expectedVersion) {
        throw new HttpError(409, 'version_conflict',
          "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
      }

      checkBucketConfig();

      await checkRateLimit(db, authUser.uid);

      const buffer = parseImageData(req, 'defaultStoreImage');
      const { output, contentType } = await validateAndProcessImage(buffer, 'defaultStoreImage');

      const assetId = generateAssetId();
      const hash = sha256(output);
      const extension = contentType === 'image/png' ? 'png' : 'webp';
      const storagePath = `company/${assetId}.${extension}`;
      const now = new Date().toISOString();
      const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

      const storage = getStorageClient();
      const bucket = storage.bucket(BUCKET_NAME!);
      const file = bucket.file(storagePath);
      await file.save(output, {
        contentType,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
          contentDisposition: 'inline',
        },
      });

      let result;
      try {
        result = await db.runTransaction(async (tx) => {
          const defaultsRef = db.collection('settings').doc('storePageDefaults');
          const snap = await tx.get(defaultsRef);
          const data = snap.data() ?? {};
          const currentVersion = typeof data.version === 'number' ? data.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const oldAssetId = data.defaultStoreImageAssetId ?? null;
          const nextVersion = currentVersion + 1;

          const assetDoc: AssetDoc = {
            kind: 'defaultStoreImage',
            locationId: null,
            storagePath,
            bytes: output.length,
            sha256: hash,
            contentType,
            status: 'active',
            uploadedBy: authUser.uid,
            createdAt: now,
          };
          tx.set(db.collection('storePageAssets').doc(assetId), assetDoc);

          if (oldAssetId) {
            tx.update(db.collection('storePageAssets').doc(oldAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const lastChange = {
            fields: ['defaultStoreImageAssetId'],
            oldValues: { defaultStoreImageAssetId: oldAssetId },
            newVersion: nextVersion,
            by: authUser.uid,
            at: now,
          };
          tx.set(defaultsRef, {
            ...data,
            defaultStoreImageAssetId: assetId,
            lastChange,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          }, { merge: true });

          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, 'defaults', 'Default store image', 'update', [
            { field: 'defaultStoreImageAssetId', oldValue: oldAssetId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, version: nextVersion, oldAssetId };
        });
      } catch (txError) {
        try {
          await file.delete();
        } catch (deleteError) {
          console.error('Failed to delete orphaned file after transaction failure:', deleteError);
        }
        throw txError;
      }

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
      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
      }

      const locationSnap = await db.collection('locations').doc(locationId).get();
      if (!locationSnap.exists) {
        return errorBody(res, 404, 'not_found', 'Location not found');
      }
      const location = locationSnap.data();

      const pageSnap = await db.collection('storePages').doc(locationId).get();
      const pageData = pageSnap.data() ?? {};
      const currentVersion = typeof pageData.version === 'number' ? pageData.version : 0;
      if (currentVersion !== expectedVersion) {
        throw new HttpError(409, 'version_conflict',
          "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
      }

      checkBucketConfig();

      await checkRateLimit(db, authUser.uid);

      const buffer = parseImageData(req, 'storePhoto');
      const { output, contentType } = await validateAndProcessImage(buffer, 'storePhoto');

      const assetId = generateAssetId();
      const hash = sha256(output);
      const extension = contentType === 'image/png' ? 'png' : 'webp';
      const storagePath = `stores/${locationId}/${assetId}.${extension}`;
      const now = new Date().toISOString();
      const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

      const storage = getStorageClient();
      const bucket = storage.bucket(BUCKET_NAME!);
      const file = bucket.file(storagePath);
      await file.save(output, {
        contentType,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
          contentDisposition: 'inline',
        },
      });

      let result;
      try {
        result = await db.runTransaction(async (tx) => {
          const pageRef = db.collection('storePages').doc(locationId);
          const pageSnap = await tx.get(pageRef);
          const pageData = pageSnap.data() ?? {};
          const currentVersion = typeof pageData.version === 'number' ? pageData.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const oldAssetId = pageData.photoAssetId ?? null;
          const nextVersion = currentVersion + 1;

          const assetDoc: AssetDoc = {
            kind: 'storePhoto',
            locationId,
            storagePath,
            bytes: output.length,
            sha256: hash,
            contentType,
            status: 'active',
            uploadedBy: authUser.uid,
            createdAt: now,
          };
          tx.set(db.collection('storePageAssets').doc(assetId), assetDoc);

          if (oldAssetId) {
            tx.update(db.collection('storePageAssets').doc(oldAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const lastChange = {
            fields: ['photoAssetId'],
            oldValues: { photoAssetId: oldAssetId },
            newVersion: nextVersion,
            by: authUser.uid,
            at: now,
          };

          if (!pageSnap.exists) {
            tx.create(pageRef, {
              reviewUrl: null,
              websiteUrl: null,
              magentoStoreId: null,
              pageEnabled: false,
              photoAssetId: assetId,
              photoUrl: publicUrl,
              lastChange,
              version: nextVersion,
              createdAt: now,
              updatedAt: now,
              updatedBy: authUser.uid,
            });
          } else {
            tx.update(pageRef, {
              photoAssetId: assetId,
              photoUrl: publicUrl,
              lastChange,
              version: nextVersion,
              updatedAt: now,
              updatedBy: authUser.uid,
            });
          }

          const storeNumber = location?.storeNumber ?? locationId;
          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, locationId, `Store ${storeNumber} photo`, 'update', [
            { field: 'photoAssetId', oldValue: oldAssetId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, version: nextVersion, oldAssetId };
        });
      } catch (txError) {
        try {
          await file.delete();
        } catch (deleteError) {
          console.error('Failed to delete orphaned file after transaction failure:', deleteError);
        }
        throw txError;
      }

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
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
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
          throw new HttpError(409, 'version_conflict',
            "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
        }

        const oldAssetId = pageData.photoAssetId ?? null;
        if (!oldAssetId) {
          return { removed: false, version: currentVersion };
        }

        const nextVersion = currentVersion + 1;
        const now = new Date().toISOString();

        const lastChange = {
          fields: ['photoAssetId'],
          oldValues: { photoAssetId: oldAssetId },
          newVersion: nextVersion,
          by: authUser.uid,
          at: now,
        };

        tx.update(pageRef, {
          photoAssetId: null,
          photoUrl: null,
          lastChange,
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
        });

        tx.update(db.collection('storePageAssets').doc(oldAssetId), {
          status: 'retired',
          retiredAt: now,
          retiredBy: authUser.uid,
        });

        const locationSnap = await db.collection('locations').doc(locationId).get();
        const storeNumber = locationSnap.data()?.storeNumber ?? locationId;

        const auditRef = db.collection('auditLog').doc();
        const entry = auditEntry(authUser, locationId, `Store ${storeNumber} photo`, 'update', [
          { field: 'photoAssetId', oldValue: oldAssetId, newValue: null },
        ], currentVersion, nextVersion);
        tx.set(auditRef, { ...entry, id: auditRef.id });

        return { removed: true, version: nextVersion, oldAssetId };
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

      const { assetId } = req.params;
      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
      }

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

      if (asset.kind === 'storePhoto') {
        if (authUser.role !== 'Admin' && authUser.role !== 'Steward') {
          return errorBody(res, 403, 'forbidden', 'Only an Admin or Steward can undo store photo changes');
        }
        if (authUser.role === 'Steward' && asset.retiredBy !== authUser.uid) {
          return errorBody(res, 403, 'forbidden', 'You can only undo your own changes');
        }
      } else if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can undo image changes');
      }

      const result = await db.runTransaction(async (tx) => {
        const now = new Date().toISOString();
        const publicUrl = `https://directory.shiekh.store/store-assets/${assetId}`;

        if (asset.kind === 'logo') {
          const defaultsRef = db.collection('settings').doc('storePageDefaults');
          const defaultsSnap = await tx.get(defaultsRef);
          const data = defaultsSnap.data() ?? {};
          const currentVersion = typeof data.version === 'number' ? data.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const currentLogoId = data.brand?.logoAssetId ?? null;
          if (currentLogoId && currentLogoId !== assetId) {
            tx.update(db.collection('storePageAssets').doc(currentLogoId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const nextVersion = currentVersion + 1;
          const brand = { ...(data.brand || {}), logoAssetId: assetId };
          tx.set(defaultsRef, {
            ...data,
            brand,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          }, { merge: true });

          tx.update(db.collection('storePageAssets').doc(assetId), {
            status: 'active',
            retiredAt: null,
            retiredBy: null,
          });

          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, 'defaults', 'Company logo (undo)', 'update', [
            { field: 'brand.logoAssetId', oldValue: currentLogoId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, status: 'active', version: nextVersion };

        } else if (asset.kind === 'defaultStoreImage') {
          const defaultsRef = db.collection('settings').doc('storePageDefaults');
          const defaultsSnap = await tx.get(defaultsRef);
          const data = defaultsSnap.data() ?? {};
          const currentVersion = typeof data.version === 'number' ? data.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const currentAssetId = data.defaultStoreImageAssetId ?? null;
          if (currentAssetId && currentAssetId !== assetId) {
            tx.update(db.collection('storePageAssets').doc(currentAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const nextVersion = currentVersion + 1;
          tx.set(defaultsRef, {
            ...data,
            defaultStoreImageAssetId: assetId,
            defaultStoreImageUrl: publicUrl,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          }, { merge: true });

          tx.update(db.collection('storePageAssets').doc(assetId), {
            status: 'active',
            retiredAt: null,
            retiredBy: null,
          });

          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, 'defaults', 'Default store image (undo)', 'update', [
            { field: 'defaultStoreImageAssetId', oldValue: currentAssetId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, status: 'active', version: nextVersion };

        } else if (asset.kind === 'storePhoto' && asset.locationId) {
          const pageRef = db.collection('storePages').doc(asset.locationId);
          const pageSnap = await tx.get(pageRef);
          const pageData = pageSnap.data() ?? {};
          const currentVersion = typeof pageData.version === 'number' ? pageData.version : 0;

          if (currentVersion !== expectedVersion) {
            throw new HttpError(409, 'version_conflict',
              "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
          }

          const currentPhotoId = pageData.photoAssetId ?? null;
          if (currentPhotoId && currentPhotoId !== assetId) {
            tx.update(db.collection('storePageAssets').doc(currentPhotoId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          const nextVersion = currentVersion + 1;
          tx.update(pageRef, {
            photoAssetId: assetId,
            photoUrl: publicUrl,
            version: nextVersion,
            updatedAt: now,
            updatedBy: authUser.uid,
          });

          tx.update(db.collection('storePageAssets').doc(assetId), {
            status: 'active',
            retiredAt: null,
            retiredBy: null,
          });

          const locationSnap = await db.collection('locations').doc(asset.locationId).get();
          const storeNumber = locationSnap.data()?.storeNumber ?? asset.locationId;

          const auditRef = db.collection('auditLog').doc();
          const entry = auditEntry(authUser, asset.locationId, `Store ${storeNumber} photo (undo)`, 'update', [
            { field: 'photoAssetId', oldValue: currentPhotoId, newValue: assetId },
          ], currentVersion, nextVersion);
          tx.set(auditRef, { ...entry, id: auditRef.id });

          return { assetId, publicUrl, status: 'active', version: nextVersion };
        }

        throw new HttpError(400, 'invalid_asset', 'Cannot undo this asset type');
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Undo asset error:', error);
      return errorBody(res, 500, 'undo_error', 'Failed to undo the asset change');
    }
  });

  router.post('/cleanup', async (_req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can run cleanup');
      }

      const result = await runAssetCleanupDryRun(db);
      return res.json({
        data: {
          dryRun: true,
          checked: result.checked,
          eligible: result.eligible,
          referenced: result.referenced,
          wouldDelete: result.wouldDelete,
          deleted: 0,
        },
      });
    } catch (error) {
      console.error('Cleanup error:', error);
      return errorBody(res, 500, 'cleanup_error', 'Failed to run cleanup');
    }
  });

  router.post('/company/undo-last-image', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin can undo image changes');
      }

      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
      }

      const result = await db.runTransaction(async (tx) => {
        const defaultsRef = db.collection('settings').doc('storePageDefaults');
        const snap = await tx.get(defaultsRef);
        const data = snap.data() ?? {};
        const currentVersion = typeof data.version === 'number' ? data.version : 0;

        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict',
            "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
        }

        const lastChange = data.lastChange as { fields?: string[]; oldValues?: Record<string, unknown>; newVersion?: number; at?: string } | undefined;
        const IMAGE_FIELDS = ['brand.logoAssetId', 'defaultStoreImageAssetId'];
        if (!lastChange || lastChange.newVersion !== currentVersion || !lastChange.fields?.some(f => IMAGE_FIELDS.includes(f))) {
          throw new HttpError(409, 'nothing_to_undo', 'There is no recent image change to undo.');
        }

        if (lastChange.at) {
          const changedAt = new Date(lastChange.at);
          const windowEnd = new Date(changedAt.getTime() + UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000);
          if (new Date() > windowEnd) {
            throw new HttpError(400, 'undo_expired', 'The undo window has expired (7 days)');
          }
        }

        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        const updates: Record<string, unknown> = {
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
          lastChange: null,
        };

        const restoredFields: string[] = [];
        const auditChanges: { field: string; oldValue: string | null; newValue: string | null }[] = [];

        if (lastChange.fields?.includes('brand.logoAssetId')) {
          const oldLogoAssetId = lastChange.oldValues?.['brand.logoAssetId'] as string | null;
          const currentLogoAssetId = data.brand?.logoAssetId ?? null;

          if (currentLogoAssetId && currentLogoAssetId !== oldLogoAssetId) {
            tx.update(db.collection('storePageAssets').doc(currentLogoAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          if (oldLogoAssetId) {
            tx.update(db.collection('storePageAssets').doc(oldLogoAssetId), {
              status: 'active',
              retiredAt: null,
              retiredBy: null,
            });
          }

          updates.brand = { ...(data.brand || {}), logoAssetId: oldLogoAssetId };
          restoredFields.push('brand.logoAssetId');
          auditChanges.push({ field: 'brand.logoAssetId', oldValue: currentLogoAssetId, newValue: oldLogoAssetId });
        }

        if (lastChange.fields?.includes('defaultStoreImageAssetId')) {
          const oldAssetId = lastChange.oldValues?.defaultStoreImageAssetId as string | null;
          const currentAssetId = data.defaultStoreImageAssetId ?? null;

          if (currentAssetId && currentAssetId !== oldAssetId) {
            tx.update(db.collection('storePageAssets').doc(currentAssetId), {
              status: 'retired',
              retiredAt: now,
              retiredBy: authUser.uid,
            });
          }

          if (oldAssetId) {
            tx.update(db.collection('storePageAssets').doc(oldAssetId), {
              status: 'active',
              retiredAt: null,
              retiredBy: null,
            });
          }

          updates.defaultStoreImageAssetId = oldAssetId;
          restoredFields.push('defaultStoreImageAssetId');
          auditChanges.push({ field: 'defaultStoreImageAssetId', oldValue: currentAssetId, newValue: oldAssetId });
        }

        tx.set(defaultsRef, { ...data, ...updates }, { merge: true });

        const auditRef = db.collection('auditLog').doc();
        const entry = auditEntry(authUser, 'defaults', 'Company images (undo)', 'update', auditChanges, currentVersion, nextVersion);
        tx.set(auditRef, { ...entry, id: auditRef.id });

        return { version: nextVersion, restoredFields };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Undo company image error:', error);
      return errorBody(res, 500, 'undo_error', 'Failed to undo the image change');
    }
  });

  router.post('/stores/:locationId/undo-last-image', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser | undefined;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Admin' && authUser.role !== 'Steward') {
        return errorBody(res, 403, 'forbidden', 'Only an Admin or Steward can undo image changes');
      }

      const { locationId } = req.params;
      const expectedVersion = req.body?.expectedVersion;
      if (typeof expectedVersion !== 'number') {
        return errorBody(res, 400, 'missing_expected_version', 'expectedVersion is required');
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
          throw new HttpError(409, 'version_conflict',
            "Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.");
        }

        const lastChange = pageData.lastChange as { fields?: string[]; oldValues?: Record<string, unknown>; newVersion?: number; at?: string } | undefined;
        if (!lastChange || lastChange.newVersion !== currentVersion || !lastChange.fields?.includes('photoAssetId')) {
          throw new HttpError(409, 'nothing_to_undo', 'There is no recent image change to undo.');
        }

        if (lastChange.at) {
          const changedAt = new Date(lastChange.at);
          const windowEnd = new Date(changedAt.getTime() + UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000);
          if (new Date() > windowEnd) {
            throw new HttpError(400, 'undo_expired', 'The undo window has expired (7 days)');
          }
        }

        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        const oldPhotoAssetId = lastChange.oldValues?.photoAssetId as string | null;
        const currentPhotoAssetId = pageData.photoAssetId ?? null;

        if (currentPhotoAssetId && currentPhotoAssetId !== oldPhotoAssetId) {
          tx.update(db.collection('storePageAssets').doc(currentPhotoAssetId), {
            status: 'retired',
            retiredAt: now,
            retiredBy: authUser.uid,
          });
        }

        if (oldPhotoAssetId) {
          tx.update(db.collection('storePageAssets').doc(oldPhotoAssetId), {
            status: 'active',
            retiredAt: null,
            retiredBy: null,
          });
        }

        const publicUrl = oldPhotoAssetId ? `https://directory.shiekh.store/store-assets/${oldPhotoAssetId}` : null;
        tx.update(pageRef, {
          photoAssetId: oldPhotoAssetId,
          photoUrl: publicUrl,
          lastChange: null,
          version: nextVersion,
          updatedAt: now,
          updatedBy: authUser.uid,
        });

        const locationSnap = await db.collection('locations').doc(locationId).get();
        const storeNumber = locationSnap.data()?.storeNumber ?? locationId;

        const auditRef = db.collection('auditLog').doc();
        const entry = auditEntry(authUser, locationId, `Store ${storeNumber} photo (undo)`, 'update', [
          { field: 'photoAssetId', oldValue: currentPhotoAssetId, newValue: oldPhotoAssetId },
        ], currentVersion, nextVersion);
        tx.set(auditRef, { ...entry, id: auditRef.id });

        return { version: nextVersion, restoredPhotoAssetId: oldPhotoAssetId };
      });

      return res.json({ data: result });
    } catch (error) {
      if (error instanceof HttpError) {
        return errorBody(res, error.status, error.code, error.message);
      }
      console.error('Undo store photo error:', error);
      return errorBody(res, 500, 'undo_error', 'Failed to undo the photo change');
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

  if (!BUCKET_NAME) {
    res.status(500).json({ error: { code: 'storage_not_configured', message: 'Storage is not configured' } });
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

  const checked = retiredSnap.size;
  let eligible = 0;
  let referenced = 0;
  let wouldDelete = 0;

  const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
  const defaults = defaultsSnap.data() ?? {};
  const logoAssetId = defaults.brand?.logoAssetId;
  const defaultImageAssetId = defaults.defaultStoreImageAssetId;

  const storePagesSnap = await db.collection('storePages').get();
  const photoAssetIds = new Set<string>();
  for (const doc of storePagesSnap.docs) {
    const photoId = doc.data()?.photoAssetId;
    if (photoId) photoAssetIds.add(photoId);
  }

  for (const doc of retiredSnap.docs) {
    const assetId = doc.id;
    eligible++;

    if (assetId === logoAssetId) {
      referenced++;
      console.log(`[cleanup dry run] Asset ${assetId} still referenced as company logo`);
      continue;
    }

    if (assetId === defaultImageAssetId) {
      referenced++;
      console.log(`[cleanup dry run] Asset ${assetId} still referenced as company default image`);
      continue;
    }

    if (photoAssetIds.has(assetId)) {
      referenced++;
      console.log(`[cleanup dry run] Asset ${assetId} still referenced as store photo`);
      continue;
    }

    wouldDelete++;
    console.log(`[cleanup dry run] Would delete asset ${assetId}`);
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

export async function getActiveDefaultStoreImageUrl(db: Firestore): Promise<string | null> {
  const defaultsSnap = await db.collection('settings').doc('storePageDefaults').get();
  const data = defaultsSnap.data();
  const assetId = data?.defaultStoreImageAssetId;
  if (!assetId || typeof assetId !== 'string') return null;

  const assetSnap = await db.collection('storePageAssets').doc(assetId).get();
  if (!assetSnap.exists) return null;

  const asset = assetSnap.data() as AssetDoc;
  if (asset.status !== 'active') return null;

  return `https://directory.shiekh.store/store-assets/${assetId}`;
}
