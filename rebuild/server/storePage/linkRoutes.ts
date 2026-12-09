import type { Request, Response, Router } from 'express';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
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
  buildButtons,
  countedButtons,
  validateCompanyOverrides,
  validateOrder,
  type CompanyLinkDefault,
  type CompanyOverrides,
  type StoreLink,
} from '../../src/lib/storePageLinks';
import type { StorePageTileDefaults } from '../../src/constants/storePage';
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

/** Audit old/new values are size-capped (plan §4.6). Longer values keep the start and say they were cut. */
export const AUDIT_VALUE_MAX = 8000;
export function capAuditValue(value: string | number | null): string | number | null {
  if (typeof value !== 'string' || value.length <= AUDIT_VALUE_MAX) return value;
  return `${value.slice(0, AUDIT_VALUE_MAX)}… (cut, ${value.length} characters in total)`;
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
    changes: changes.map((c) => ({ field: c.field, oldValue: capAuditValue(c.oldValue), newValue: capAuditValue(c.newValue) })),
    previousVersion,
    newVersion,
  };
}

export function companyDefaults(tiles: StorePageTileDefaults): CompanyLinkDefault[] {
  return COMPANY_TILE_KEYS.map((key) => ({
    key,
    label: tiles[key].label,
    url: savedCompanyTileUrl(key, tiles[key]),
    show: tiles[key].show === true,
  }));
}

/** Pass the transaction so the 12-button cap reads the company buttons inside it (a company change at the same moment makes one of the two retry). */
export async function loadCompanyTiles(db: Firestore, tx?: Transaction): Promise<StorePageTileDefaults> {
  const ref = db.collection('settings').doc('storePageDefaults');
  const snap = tx ? await tx.get(ref) : await ref.get();
  const parsed = snap.exists ? validateStorePageTiles(snap.data()?.tiles) : null;
  return parsed?.ok ? parsed.tiles : EMPTY_STORE_PAGE_TILES;
}

export function readOverrides(raw: unknown): CompanyOverrides {
  const parsed = validateCompanyOverrides(raw);
  return parsed.ok ? parsed.overrides : {};
}

export function readOrder(raw: unknown): string[] {
  const parsed = validateOrder(raw);
  return parsed.ok ? parsed.order : [];
}

/** How many buttons a store would count toward the 12 with this page and these company tiles. */
export function storeButtonCount(page: Record<string, unknown> | null, tiles: StorePageTileDefaults): number {
  return countedButtons(buildButtons({
    reviewUrl: typeof page?.reviewUrl === 'string' && page.reviewUrl ? page.reviewUrl : null,
    shopVisible: typeof page?.magentoStoreId === 'string' && !!page.magentoStoreId,
    reviewFeatured: page?.reviewFeatured !== false,
    company: companyDefaults(tiles),
    links: readStoredLinks(page?.links),
    order: readOrder(page?.order),
    overrides: readOverrides(page?.companyOverrides),
    timeZone: 'America/Los_Angeles',
  }));
}

export function linkLimitError(): HttpError {
  return new HttpError(409, 'link_limit', `A store can show at most ${MAX_LINKS_PER_STORE} buttons. Remove or hide a button first.`);
}

export function readStoredLinks(raw: unknown): StoreLink[] {
  const parsed = validateStoreLinks(Array.isArray(raw) ? raw : []);
  return parsed.ok ? parsed.links : [];
}

/** True when the page has saved links that fail today's check. Saving or undoing then would write [] over them. */
export function storedLinksInvalid(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  if (!Array.isArray(raw)) return true;
  return raw.length > 0 && !validateStoreLinks(raw).ok;
}

export function storedLinksError(): HttpError {
  return new HttpError(409, 'stored_links_invalid', 'This store\'s saved links could not be read, so nothing was changed. Ask an Admin to check this store\'s links before making changes.');
}

export const LAYOUT_FIELDS = ['links', 'order', 'companyOverrides', 'reviewFeatured'];

export interface Layout {
  links: StoreLink[];
  order: string[];
  companyOverrides: CompanyOverrides;
  reviewFeatured: boolean;
}

export function readLayout(page: Record<string, unknown> | null | undefined): Layout {
  return {
    links: readStoredLinks(page?.links),
    order: readOrder(page?.order),
    companyOverrides: readOverrides(page?.companyOverrides),
    reviewFeatured: page?.reviewFeatured !== false,
  };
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
      const extra = Object.keys(body).filter((k) => !LAYOUT_FIELDS.includes(k) && k !== 'expectedVersion');
      if (extra.length) return errorBody(res, 400, 'invalid_field', 'Only this store\'s buttons can be saved here.');
      const expectedVersion = parseExpectedVersion(body.expectedVersion);
      if (expectedVersion === null) return errorBody(res, 400, 'expected_version_required', 'expectedVersion is required');
      if (!LAYOUT_FIELDS.some((k) => body[k] !== undefined)) return errorBody(res, 400, 'no_changes', 'Nothing to save.');
      const parsed = body.links === undefined ? null : validateStoreLinks(body.links);
      if (parsed && !parsed.ok) return errorBody(res, 400, 'invalid_links', parsed.message);
      const order = body.order === undefined ? null : validateOrder(body.order);
      if (order && !order.ok) return errorBody(res, 400, 'invalid_order', order.message);
      const overrides = body.companyOverrides === undefined ? null : validateCompanyOverrides(body.companyOverrides);
      if (overrides && !overrides.ok) return errorBody(res, 400, 'invalid_company_change', overrides.message);
      if (body.reviewFeatured !== undefined && typeof body.reviewFeatured !== 'boolean') {
        return errorBody(res, 400, 'invalid_field', 'Featured must be yes or no.');
      }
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
        if (storedLinksInvalid(current?.links)) throw storedLinksError();
        const oldLayout = readLayout(current);
        const nextLayout: Layout = {
          links: parsed && parsed.ok ? parsed.links : oldLayout.links,
          order: order && order.ok ? order.order : oldLayout.order,
          companyOverrides: overrides && overrides.ok ? overrides.overrides : oldLayout.companyOverrides,
          reviewFeatured: typeof body.reviewFeatured === 'boolean' ? body.reviewFeatured : oldLayout.reviewFeatured,
        };
        const tiles = await loadCompanyTiles(db, tx);
        if (storeButtonCount({ ...(current ?? {}), ...nextLayout }, tiles) > MAX_LINKS_PER_STORE) throw linkLimitError();
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        const changed = LAYOUT_FIELDS.filter((f) => asJson(oldLayout[f as keyof Layout]) !== asJson(nextLayout[f as keyof Layout]));
        if (!changed.length) throw new HttpError(400, 'no_changes', 'Nothing changed.');
        const lastChange: LastChange = { fields: changed, oldValues: { ...oldLayout }, newVersion: nextVersion, by: authUser.uid, at: now };
        const write = { ...nextLayout, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange };
        if (!snap.exists) {
          tx.create(pageRef, { reviewUrl: null, websiteUrl: null, magentoStoreId: null, pageEnabled: false, createdAt: now, ...write });
        } else {
          tx.update(pageRef, write);
        }
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, locationId, storeName(location), changed.map((f) => ({
          field: f, oldValue: asJson(oldLayout[f as keyof Layout]), newValue: asJson(nextLayout[f as keyof Layout]),
        })), currentVersion, nextVersion, now, auditRef.id));
        return { ...nextLayout, version: nextVersion, updatedAt: now, canUndo: true };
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
        if (!last || !last.fields?.some((f) => LAYOUT_FIELDS.includes(f)) || last.newVersion !== currentVersion) {
          throw new HttpError(409, 'nothing_to_undo', 'There is no recent button change to undo.');
        }
        if (storedLinksInvalid(current?.links) || storedLinksInvalid((last.oldValues as Record<string, unknown> | undefined)?.links)) throw storedLinksError();
        const nowLayout = readLayout(current);
        const oldLayout = readLayout(last.oldValues as Record<string, unknown>);
        const restored: Layout = { ...nowLayout };
        for (const f of last.fields) {
          if (LAYOUT_FIELDS.includes(f)) (restored as unknown as Record<string, unknown>)[f] = oldLayout[f as keyof Layout];
        }
        const tiles = await loadCompanyTiles(db, tx);
        if (storeButtonCount({ ...(current ?? {}), ...restored }, tiles) > MAX_LINKS_PER_STORE) throw linkLimitError();
        const now = new Date().toISOString();
        const nextVersion = currentVersion + 1;
        tx.update(pageRef, { ...restored, version: nextVersion, updatedAt: now, updatedBy: authUser.uid, lastChange: null });
        const auditRef = db.collection('auditLog').doc();
        tx.set(auditRef, auditDoc(authUser, locationId, `${storeName(location)} (undo)`, last.fields.filter((f) => LAYOUT_FIELDS.includes(f)).map((f) => ({
          field: f, oldValue: asJson(nowLayout[f as keyof Layout]), newValue: asJson(restored[f as keyof Layout]),
        })), currentVersion, nextVersion, now, auditRef.id));
        return { ...restored, version: nextVersion, updatedAt: now, canUndo: false };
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
