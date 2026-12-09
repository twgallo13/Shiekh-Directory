import type { Request, Response, Router } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import type { AuthUser, Location } from '../../src/types';
import { COMPANY_TILE_KEYS, EMPTY_STORE_PAGE_TILES } from '../../src/constants/storePage';
import { parseExpectedVersion, savedCompanyTileUrl, validateStorePageTiles } from '../../src/lib/storePageValidation';
import {
  MAX_LINKS_PER_STORE,
  isLinkGridMax,
  resolveCustomerService,
  resolveLinkGridMax,
  validateCustomerService,
  validateStoreLinks,
  type StoreLink,
} from '../../src/lib/storePageLinks';
import { HttpError } from './httpError';

/** One-step undo. Allowed only while nothing newer has been saved (version still matches). */
export interface LastChange {
  fields: string[];
  oldValues: Record<string, unknown>;
  newVersion: number;
  by: string;
  at: string;
}

function errorBody(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message, requestId: res.locals.requestId } });
}

function asJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function auditDoc(
  authUser: AuthUser,
  entityId: string,
  entityName: string,
  changes: { field: string; oldValue: string | number | null; newValue: string | number | null }[],
  previousVersion: number,
  newVersion: number,
  now: string,
  id: string,
) {
  return {
    id,
    timestamp: now,
    userId: authUser.uid,
    userEmail: authUser.email,
    userRole: authUser.role,
    action: 'update' as const,
    entityType: 'store-page' as const,
    entityId,
    entityName,
    changes,
    previousVersion,
    newVersion,
  };
}

/** Review + shop + company tiles that show on this store, before its own links. */
export async function fixedLinkCount(db: Firestore, page: Record<string, unknown> | null): Promise<number> {
  const snap = await db.collection('settings').doc('storePageDefaults').get();
  const parsed = snap.exists ? validateStorePageTiles(snap.data()?.tiles) : null;
  const tiles = parsed?.ok ? parsed.tiles : EMPTY_STORE_PAGE_TILES;
  let count = 0;
  if (typeof page?.reviewUrl === 'string' && page.reviewUrl) count += 1;
  if (typeof page?.magentoStoreId === 'string' && page.magentoStoreId) count += 1;
  for (const key of COMPANY_TILE_KEYS) {
    if (tiles[key].show && savedCompanyTileUrl(key, tiles[key])) count += 1;
  }
  return count;
}

export function readStoredLinks(raw: unknown): StoreLink[] {
  const parsed = validateStoreLinks(Array.isArray(raw) ? raw : []);
  return parsed.ok ? parsed.links : [];
}

function storeName(location: Location): string {
  return `Store landing page ${location.storeNumber}`;
}

/** Store links: Admins and Stewards, any store. */
export function registerStoreLinkRoutes(router: Router, db: Firestore): void {
  router.put('/:locationId/links', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Steward' && authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only a Steward or Admin can edit store links');
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(body).filter((k) => k !== 'expectedVersion' && k !== 'links');
      if (extra.length) return errorBody(res, 400, 'invalid_field', 'Only links can be saved here.');
      const expectedVersion = parseExpectedVersion(body.expectedVersion);
      if (expectedVersion === null) return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      const parsed = validateStoreLinks(body.links);
      if (!parsed.ok) return errorBody(res, 400, 'invalid_links', parsed.message);
      const { locationId } = req.params;
      const locationSnap = await db.collection('locations').doc(locationId).get();
      if (!locationSnap.exists) return errorBody(res, 404, 'not_found', 'Location not found');
      const location = locationSnap.data() as Location;

      const saved = await db.runTransaction(async (tx) => {
        const pageRef = db.collection('storePages').doc(locationId);
        const snap = await tx.get(pageRef);
        const current = snap.exists ? snap.data() as Record<string, unknown> : null;
        const currentVersion = current ? Number(current.version ?? 0) : 0;
        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict', 'This store landing page was updated. Reload and try again.');
        }
        const fixed = await fixedLinkCount(db, current);
        if (fixed + parsed.links.length > MAX_LINKS_PER_STORE) {
          throw new HttpError(409, 'link_limit', `A store can have at most ${MAX_LINKS_PER_STORE} links. This store already shows ${fixed} Shiekh and store buttons, so it can add ${Math.max(0, MAX_LINKS_PER_STORE - fixed)} of its own.`);
        }
        const oldLinks = readStoredLinks(current?.links);
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        const lastChange: LastChange = { fields: ['links'], oldValues: { links: oldLinks }, newVersion: nextVersion, by: authUser.uid, at: now };
        const write = { links: parsed.links, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange };
        if (!snap.exists) {
          tx.create(pageRef, { reviewUrl: null, websiteUrl: null, magentoStoreId: null, pageEnabled: false, createdAt: now, ...write });
        } else {
          tx.update(pageRef, write);
        }
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, locationId, storeName(location), [
          { field: 'links', oldValue: asJson(oldLinks), newValue: asJson(parsed.links) },
        ], currentVersion, nextVersion, now, auditRef.id));
        return { links: parsed.links, version: nextVersion, updatedAt: now, canUndo: true };
      });
      return res.json({ data: saved });
    } catch (error) {
      if (error instanceof HttpError) return errorBody(res, error.status, error.code, error.message);
      console.error('Save store links error:', error);
      return errorBody(res, 500, 'update_error', 'Failed to save store links');
    }
  });

  router.post('/:locationId/links/undo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser;
      if (!authUser) return errorBody(res, 401, 'unauthorized', 'Not authenticated');
      if (authUser.role !== 'Steward' && authUser.role !== 'Admin') {
        return errorBody(res, 403, 'forbidden', 'Only a Steward or Admin can undo store link changes');
      }
      const expectedVersion = parseExpectedVersion(req.body?.expectedVersion);
      if (expectedVersion === null) return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      const { locationId } = req.params;
      const locationSnap = await db.collection('locations').doc(locationId).get();
      if (!locationSnap.exists) return errorBody(res, 404, 'not_found', 'Location not found');
      const location = locationSnap.data() as Location;
      const saved = await db.runTransaction(async (tx) => {
        const pageRef = db.collection('storePages').doc(locationId);
        const snap = await tx.get(pageRef);
        const current = snap.exists ? snap.data() as Record<string, unknown> : null;
        const currentVersion = current ? Number(current.version ?? 0) : 0;
        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict', 'This store landing page was updated. Reload and try again.');
        }
        const last = current?.lastChange as LastChange | null | undefined;
        if (!last || !last.fields?.includes('links') || last.newVersion !== currentVersion) {
          throw new HttpError(409, 'nothing_to_undo', 'There is no recent link change to undo.');
        }
        const restored = readStoredLinks(last.oldValues?.links);
        const fixed = await fixedLinkCount(db, current);
        if (fixed + restored.length > MAX_LINKS_PER_STORE) {
          throw new HttpError(409, 'link_limit', `Undo would go over ${MAX_LINKS_PER_STORE} links for this store.`);
        }
        const nowLinks = readStoredLinks(current?.links);
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        tx.update(pageRef, { links: restored, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange: null });
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, locationId, `${storeName(location)} (undo)`, [
          { field: 'links', oldValue: asJson(nowLinks), newValue: asJson(restored) },
        ], currentVersion, nextVersion, now, auditRef.id));
        return { links: restored, version: nextVersion, updatedAt: now, canUndo: false };
      });
      return res.json({ data: saved });
    } catch (error) {
      if (error instanceof HttpError) return errorBody(res, error.status, error.code, error.message);
      console.error('Undo store links error:', error);
      return errorBody(res, 500, 'update_error', 'Failed to undo the store link change');
    }
  });
}

/** Company-wide link grid max and Customer Service. Mounted under the Admin-only router. */
export function registerStorePageSettingsRoutes(router: Router, db: Firestore): void {
  router.put('/store-page-settings', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser;
      if (!authUser || authUser.role !== 'Admin') {
        return errorBody(res, 403, 'access_denied', 'Only an Admin can change these settings');
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(body).filter((k) => !['expectedVersion', 'linkGridMax', 'customerService'].includes(k));
      if (extra.length) return errorBody(res, 400, 'invalid_field', 'Only the link spots and Customer Service can be saved here.');
      const expectedVersion = parseExpectedVersion(body.expectedVersion);
      if (expectedVersion === null) return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      if (body.linkGridMax === undefined && body.customerService === undefined) {
        return errorBody(res, 400, 'no_changes', 'Send the link spots or Customer Service.');
      }
      if (body.linkGridMax !== undefined && !isLinkGridMax(body.linkGridMax)) {
        return errorBody(res, 400, 'invalid_link_grid_max', 'Visible link spots must be 3, 6, 9 or 12.');
      }
      let customerService: ReturnType<typeof resolveCustomerService> | undefined;
      if (body.customerService !== undefined) {
        const parsed = validateCustomerService(body.customerService);
        if (!parsed.ok) return errorBody(res, 400, 'invalid_customer_service', parsed.message);
        customerService = parsed.value;
      }
      const saved = await db.runTransaction(async (tx) => {
        const ref = db.collection('settings').doc('storePageDefaults');
        const snap = await tx.get(ref);
        const data = snap.data();
        const currentVersion = snap.exists ? Number(data?.version ?? 0) : 0;
        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict', 'These settings were updated. Reload and try again.');
        }
        const oldMax = resolveLinkGridMax(data?.linkGridMax);
        const oldCs = resolveCustomerService(data?.customerService);
        const nextMax = body.linkGridMax !== undefined ? body.linkGridMax as number : oldMax;
        const nextCs = customerService ?? oldCs;
        const changes: { field: string; oldValue: string | number | null; newValue: string | number | null }[] = [];
        const fields: string[] = [];
        if (nextMax !== oldMax || body.linkGridMax !== undefined && data?.linkGridMax === undefined) {
          changes.push({ field: 'linkGridMax', oldValue: oldMax, newValue: nextMax });
          fields.push('linkGridMax');
        }
        if (asJson(nextCs) !== asJson(oldCs) || customerService && data?.customerService === undefined) {
          changes.push({ field: 'customerService', oldValue: asJson(oldCs), newValue: asJson(nextCs) });
          fields.push('customerService');
        }
        if (!changes.length) throw new HttpError(400, 'no_changes', 'Nothing changed.');
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        const lastChange: LastChange = {
          fields,
          oldValues: { linkGridMax: oldMax, customerService: oldCs },
          newVersion: nextVersion,
          by: authUser.uid,
          at: now,
        };
        const write = { linkGridMax: nextMax, customerService: nextCs, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange };
        if (!snap.exists) tx.create(ref, { tiles: EMPTY_STORE_PAGE_TILES, ...write });
        else tx.update(ref, write);
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, 'defaults', 'All stores: link spots and Customer Service', changes, currentVersion, nextVersion, now, auditRef.id));
        return { linkGridMax: nextMax, customerService: nextCs, version: nextVersion, updatedAt: now, canUndo: true };
      });
      return res.json({ data: saved });
    } catch (error) {
      if (error instanceof HttpError) return errorBody(res, error.status, error.code, error.message);
      console.error('Save store page settings error:', error);
      return errorBody(res, 500, 'update_error', 'Failed to save the settings');
    }
  });

  router.post('/store-page-settings/undo', async (req: Request, res: Response) => {
    try {
      const authUser = res.locals.authUser as AuthUser;
      if (!authUser || authUser.role !== 'Admin') {
        return errorBody(res, 403, 'access_denied', 'Only an Admin can change these settings');
      }
      const expectedVersion = parseExpectedVersion(req.body?.expectedVersion);
      if (expectedVersion === null) return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      const saved = await db.runTransaction(async (tx) => {
        const ref = db.collection('settings').doc('storePageDefaults');
        const snap = await tx.get(ref);
        const data = snap.data();
        const currentVersion = snap.exists ? Number(data?.version ?? 0) : 0;
        if (currentVersion !== expectedVersion) {
          throw new HttpError(409, 'version_conflict', 'These settings were updated. Reload and try again.');
        }
        const last = data?.lastChange as LastChange | null | undefined;
        if (!last || last.newVersion !== currentVersion || !last.fields?.some((f) => f === 'linkGridMax' || f === 'customerService')) {
          throw new HttpError(409, 'nothing_to_undo', 'There is no recent change to undo.');
        }
        const curMax = resolveLinkGridMax(data?.linkGridMax);
        const curCs = resolveCustomerService(data?.customerService);
        const nextMax = last.fields.includes('linkGridMax') ? resolveLinkGridMax(last.oldValues.linkGridMax) : curMax;
        const nextCs = last.fields.includes('customerService') ? resolveCustomerService(last.oldValues.customerService) : curCs;
        const changes: { field: string; oldValue: string | number | null; newValue: string | number | null }[] = [];
        if (last.fields.includes('linkGridMax')) changes.push({ field: 'linkGridMax', oldValue: curMax, newValue: nextMax });
        if (last.fields.includes('customerService')) changes.push({ field: 'customerService', oldValue: asJson(curCs), newValue: asJson(nextCs) });
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        tx.update(ref, { linkGridMax: nextMax, customerService: nextCs, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange: null });
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, 'defaults', 'All stores: link spots and Customer Service (undo)', changes, currentVersion, nextVersion, now, auditRef.id));
        return { linkGridMax: nextMax, customerService: nextCs, version: nextVersion, updatedAt: now, canUndo: false };
      });
      return res.json({ data: saved });
    } catch (error) {
      if (error instanceof HttpError) return errorBody(res, error.status, error.code, error.message);
      console.error('Undo store page settings error:', error);
      return errorBody(res, 500, 'update_error', 'Failed to undo the change');
    }
  });
}
