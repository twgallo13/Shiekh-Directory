import { Router, type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import type { Closure, DayOfWeek, HoursException, Location, StandardHours } from '../../src/types';
import { findActiveClosure } from '../../src/lib/operatingState';
import { requireLegacyScope, sendLegacyError } from '../middleware/legacyApiAuth';
import {
  COMPANY_TILE_KEYS,
  COMPANY_TILE_ORDER,
} from '../../src/constants/storePage';
import {
  cleanText,
  parseMagentoStoreId,
  savedCompanyTileUrl,
  validateCompanyUrl,
  validateHoursException,
  readDefaultStoreImageUrl,
  readFindStoreUrl,
  validateReviewUrl,
  validateWebsiteUrl,
} from '../../src/lib/storePageValidation';
import {
  linkStatus,
  orderLinks,
  resolveCustomerService,
  resolveLinkGridMax,
  validateStoreLinks,
} from '../../src/lib/storePageLinks';

const DAYS: DayOfWeek[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const NOT_FOUND = { code: 'store_not_found', message: 'Store not found.' };

interface PageRecord {
  reviewUrl?: string | null;
  websiteUrl?: string | null;
  magentoStoreId?: string | null;
  pageEnabled?: boolean;
  updatedAt?: string;
  links?: unknown;
}

/** Store links for the feed. Named fields only; featured first, then saved order. */
export function publicBlocks(rawLinks: unknown, timeZone: string, now: Date = new Date()): Record<string, unknown>[] {
  const parsed = validateStoreLinks(Array.isArray(rawLinks) ? rawLinks : []);
  if (!parsed.ok) return [];
  return orderLinks(parsed.links).map((link, index) => ({
    id: link.id,
    type: 'link',
    label: link.label,
    url: link.url,
    icon: link.icon,
    featured: link.featured,
    order: index + 1,
    startDate: link.startDate,
    endDate: link.endDate,
    status: linkStatus(link, timeZone, now),
    scope: 'store',
    source: 'directory',
  }));
}

/**
 * SAFEGUARD: every public field is assigned by name.
 * Do not spread a location, closure, person, or page document into the response.
 */
export function buildPublicStore(
  location: Location,
  page: PageRecord | null,
  exceptions: HoursException[],
  closure: Closure | null,
  now: Date = new Date(),
): Record<string, unknown> {
  const storeNumber = cleanText(location.storeNumber, 20);
  const name = cleanText(location.name, 100);
  if (location.lifecycle === 'retired') {
    return { storeNumber, status: 'Retired', name };
  }
  const status = closure ? 'Temporarily Closed' : 'Active';
  const review = validateReviewUrl(page?.reviewUrl ?? null);
  const website = validateWebsiteUrl(page?.websiteUrl ?? null);
  if (page?.pageEnabled !== true) {
    const offAddress = location.address || { city: '', state: '' };
    return {
      storeNumber,
      status,
      pageEnabled: false,
      name,
      address: {
        city: cleanText(offAddress.city, 80),
        state: cleanText(offAddress.state, 40),
      },
      reviewUrl: review.ok ? review.href : null,
      websiteUrl: website.ok ? website.href : null,
    };
  }

  const address = location.address || { street: '', city: '', state: '', zip: '', country: 'US' };
  const magento = parseMagentoStoreId(page?.magentoStoreId ?? null);
  const phone = location.phonePublic === true ? cleanText(location.mainPhone, 20) : '';
  const body: Record<string, unknown> = {
    storeNumber,
    status,
    pageEnabled: true,
    updatedAt: typeof page?.updatedAt === 'string' ? page.updatedAt : null,
    name,
    mallOrCenterName: cleanText(location.mallOrCenterName, 100),
    address: {
      street: cleanText(address.street, 120),
      suite: cleanText(address.suite, 40),
      city: cleanText(address.city, 80),
      state: cleanText(address.state, 40),
      zip: cleanText(address.zip, 20),
    },
    timeZone: cleanText(location.timeZone, 64) || 'America/Los_Angeles',
    ...(phone ? { phone } : {}),
    hours: mapHours(location.standardHours, exceptions),
    temporaryClosure: mapClosure(closure),
    reviewUrl: review.ok ? review.href : null,
    websiteUrl: website.ok ? website.href : null,
    magentoStoreId: magento.ok ? magento.id : null,
  };
  const blocks = publicBlocks(page?.links, String(body.timeZone), now);
  if (blocks.length > 0) body.blocks = blocks;
  return body;
}

function mapHours(standard: StandardHours | null | undefined, exceptions: HoursException[]): Record<string, unknown> | null {
  if (!standard || typeof standard !== 'object') return null;
  const weekly: Record<string, unknown> = {};
  for (const day of DAYS) {
    const hours = standard[day] as { closed?: boolean; intervals?: Array<{ open?: string; close?: string }> } | null | undefined;
    if (hours == null) {
      weekly[day] = { closed: false, intervals: [], unknown: true };
      continue;
    }
    if (hours.closed === true) {
      weekly[day] = { closed: true, intervals: [] };
      continue;
    }
    const intervals = Array.isArray(hours.intervals)
      ? hours.intervals
        .filter((interval) => interval && typeof interval.open === 'string' && typeof interval.close === 'string')
        .map((interval) => ({ open: interval.open, close: interval.close }))
      : [];
    weekly[day] = { closed: false, intervals };
  }
  const mapped = exceptions
    .map((exception) => {
      const validated = validateHoursException(exception);
      if (!validated.ok) return null;
      return {
        type: validated.value.type,
        label: cleanText(validated.value.label, 60),
        startDate: validated.value.startDate,
        endDate: validated.value.endDate,
        closed: validated.value.closed,
        intervals: validated.value.intervals,
      };
    })
    .filter((exception): exception is NonNullable<typeof exception> => exception !== null)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.label.localeCompare(b.label));
  return { weekly, exceptions: mapped };
}

function mapClosure(closure: Closure | null): { publicExplanation: string; reopensOn: string | null } | null {
  if (!closure) return null;
  const ends = typeof closure.endsAt === 'string' ? closure.endsAt : '';
  return {
    publicExplanation: cleanText(closure.publicExplanation, 300),
    reopensOn: /^\d{4}-\d{2}-\d{2}/.test(ends) ? ends.slice(0, 10) : null,
  };
}

function companyTiles(raw: unknown): Record<string, unknown>[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const record = raw as Record<string, unknown>;
  const result: Record<string, unknown>[] = [];
  for (const key of COMPANY_TILE_KEYS) {
    const row = record[key];
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const fields = row as Record<string, unknown>;
    if (fields.show === false) continue;
    const url = savedCompanyTileUrl(key, row);
    if (!url) continue;
    const label = cleanText(fields.label, 40) || key;
    if (key === 'app') {
      const ios = validateCompanyUrl(fields.iosUrl, false);
      const android = validateCompanyUrl(fields.androidUrl, false);
      result.push({
        key,
        label,
        url,
        ...(ios.ok && ios.href ? { iosUrl: ios.href } : {}),
        ...(android.ok && android.href ? { androidUrl: android.href } : {}),
        order: COMPANY_TILE_ORDER[key],
      });
      continue;
    }
    result.push({
      key,
      label,
      url,
      order: COMPANY_TILE_ORDER[key],
    });
  }
  return result;
}

function savedPublicUrl(raw: unknown, read: (value: unknown) => { action: string; href?: string }): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const parsed = read(raw);
  return parsed.action === 'set' && parsed.href ? parsed.href : null;
}

interface FeedDefaults {
  tiles: Record<string, unknown>[];
  links: Record<string, string>;
  linkGridMax: number;
  customerService: { phone: string; email: string };
}

async function loadDefaults(db: Firestore): Promise<FeedDefaults> {
  const snap = await db.collection('settings').doc('storePageDefaults').get();
  const data = snap.data();
  const linkGridMax = resolveLinkGridMax(data?.linkGridMax);
  const cs = resolveCustomerService(data?.customerService);
  const customerService = { phone: cs.phone, email: cs.email };
  if (!snap.exists) return { tiles: [], links: {}, linkGridMax, customerService };
  const links: Record<string, string> = {};
  const findStoreUrl = savedPublicUrl(data?.findStoreUrl, readFindStoreUrl);
  const defaultStoreImageUrl = savedPublicUrl(data?.defaultStoreImageUrl, readDefaultStoreImageUrl);
  if (findStoreUrl) links.findStoreUrl = findStoreUrl;
  if (defaultStoreImageUrl) links.defaultStoreImageUrl = defaultStoreImageUrl;
  return { tiles: companyTiles(data?.tiles), links, linkGridMax, customerService };
}

function chooseLocation(docs: FirebaseFirestore.QueryDocumentSnapshot[]): FirebaseFirestore.QueryDocumentSnapshot | null {
  const stores = docs.filter((doc) => {
    const data = doc.data() as Location;
    return data.kind === 'store' && data.lifecycle !== 'planned';
  });
  const active = stores.filter((doc) => (doc.data() as Location).lifecycle === 'active');
  const pool = active.length > 0 ? active : stores.filter((doc) => (doc.data() as Location).lifecycle === 'retired');
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => {
    const aTime = String((a.data() as Location).updatedAt || '');
    const bTime = String((b.data() as Location).updatedAt || '');
    if (aTime !== bTime) return bTime.localeCompare(aTime);
    return a.id.localeCompare(b.id);
  })[0];
}

async function loadClosure(db: Firestore, locationId: string, timeZone: string): Promise<Closure | null> {
  const snap = await db.collection('locations').doc(locationId).collection('closures')
    .where('status', '==', 'active')
    .get();
  const closures = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Closure);
  return findActiveClosure(closures, new Date(), timeZone || 'America/Los_Angeles');
}

async function loadExceptions(db: Firestore, locationId: string): Promise<HoursException[]> {
  const snap = await db.collection('locations').doc(locationId).collection('hoursExceptions').get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as HoursException);
}

async function toPublic(db: Firestore, doc: FirebaseFirestore.QueryDocumentSnapshot): Promise<Record<string, unknown>> {
  const location = { id: doc.id, ...doc.data() } as Location;
  if (location.lifecycle === 'retired') {
    return buildPublicStore(location, null, [], null);
  }
  const pageSnap = await db.collection('storePages').doc(doc.id).get();
  const page = pageSnap.exists ? pageSnap.data() as PageRecord : null;
  if (page?.pageEnabled !== true) {
    const closure = await loadClosure(db, doc.id, location.timeZone || 'America/Los_Angeles');
    return buildPublicStore(location, page, [], closure);
  }
  const [closure, exceptions] = await Promise.all([
    loadClosure(db, doc.id, location.timeZone || 'America/Los_Angeles'),
    loadExceptions(db, doc.id),
  ]);
  return buildPublicStore(location, page, exceptions, closure);
}

export function createPublicProfileRouter(db: Firestore): Router {
  const router = Router();
  router.use(requireLegacyScope('public-profile:read'));

  router.get('/stores', async (_req: Request, res: Response) => {
    try {
      const [locationsSnap, defaults] = await Promise.all([
        db.collection('locations').where('kind', '==', 'store').get(),
        loadDefaults(db),
      ]);
      const byNumber = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
      for (const doc of locationsSnap.docs) {
        const data = doc.data() as Location;
        if (data.lifecycle === 'planned') continue;
        const number = String(data.storeNumber ?? '');
        const list = byNumber.get(number) ?? [];
        list.push(doc);
        byNumber.set(number, list);
      }
      const chosen = [...byNumber.values()]
        .map((group) => chooseLocation(group))
        .filter((doc): doc is FirebaseFirestore.QueryDocumentSnapshot => doc !== null)
        .sort((a, b) => String((a.data() as Location).storeNumber).localeCompare(String((b.data() as Location).storeNumber), undefined, { numeric: true }));
      const stores = [];
      for (const doc of chosen) stores.push(await toPublic(db, doc));
      const body: Record<string, unknown> = {
        contractVersion: 'public-profile.v1',
        generatedAt: new Date().toISOString(),
        companyTiles: defaults.tiles,
      };
      if (defaults.links.findStoreUrl) body.findStoreUrl = defaults.links.findStoreUrl;
      if (defaults.links.defaultStoreImageUrl) body.defaultStoreImageUrl = defaults.links.defaultStoreImageUrl;
      body.linkGridMax = defaults.linkGridMax;
      body.customerService = defaults.customerService;
      body.stores = stores;
      return res.json(body);
    } catch (error) {
      console.error('Public profile list error:', error);
      return sendLegacyError(res, 500, 'internal_error', 'An unexpected error occurred.');
    }
  });

  router.get('/stores/:storeNumber', async (req: Request, res: Response) => {
    try {
      const { storeNumber } = req.params;
      if (!/^\d+$/.test(storeNumber)) {
        return sendLegacyError(res, 400, 'invalid_store_number', 'Store number must be digits only.');
      }
      const locationsSnap = await db.collection('locations').where('storeNumber', '==', storeNumber).get();
      const chosen = chooseLocation(locationsSnap.docs);
      if (!chosen) return sendLegacyError(res, 404, NOT_FOUND.code, NOT_FOUND.message);
      const defaults = await loadDefaults(db);
      const body: Record<string, unknown> = {
        contractVersion: 'public-profile.v1',
        generatedAt: new Date().toISOString(),
        companyTiles: defaults.tiles,
      };
      if (defaults.links.findStoreUrl) body.findStoreUrl = defaults.links.findStoreUrl;
      if (defaults.links.defaultStoreImageUrl) body.defaultStoreImageUrl = defaults.links.defaultStoreImageUrl;
      body.linkGridMax = defaults.linkGridMax;
      body.customerService = defaults.customerService;
      body.stores = [await toPublic(db, chosen)];
      return res.json(body);
    } catch (error) {
      console.error('Public profile store error:', error);
      return sendLegacyError(res, 500, 'internal_error', 'An unexpected error occurred.');
    }
  });

  return router;
}
