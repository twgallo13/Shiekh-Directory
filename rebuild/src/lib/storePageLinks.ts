/**
 * Store landing page links, link grid and Customer Service (plan v6, P2).
 * Shared by the server (validation, feed) and the admin screen (preview).
 */

export const LINK_GRID_MAX_OPTIONS = [3, 6, 9, 12] as const;
export type LinkGridMax = (typeof LINK_GRID_MAX_OPTIONS)[number];
export const DEFAULT_LINK_GRID_MAX: LinkGridMax = 9;
/** Most links one store can have (review + shop + company + store links). */
export const MAX_LINKS_PER_STORE = 12;
export const DEFAULT_CUSTOMER_SERVICE_EMAIL = 'support@shiekh.com';
export const DEFAULT_CUSTOMER_SERVICE_PHONE = '1-888-574-4354';
export const DEFAULT_REVIEW_LABEL = 'Review us';
export const DEFAULT_SHOP_LABEL = 'Shop this store';

export const LINK_ICONS = [
  'standard', 'star', 'bag', 'phone', 'calendar', 'crown', 'card', 'camera', 'returns', 'gift', 'tag', 'link',
] as const;
export type LinkIcon = (typeof LINK_ICONS)[number];
export const LINK_ICON_LABELS: Record<LinkIcon, string> = {
  standard: 'Standard icon', star: 'Star', bag: 'Shopping bag', phone: 'Phone app', calendar: 'Calendar',
  crown: 'Crown', card: 'Card', camera: 'Camera (social)', returns: 'Return arrow', gift: 'Gift', tag: 'Tag', link: 'Link',
};

export interface StoreLink {
  id: string;
  label: string;
  url: string;
  icon: LinkIcon;
  featured: boolean;
  startDate: string | null;
  endDate: string | null;
}

export interface CustomerService {
  phone: string;
  email: string;
}

export type LinkStatus = 'scheduled' | 'active' | 'ended';

const MAX_URL = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** Readers: a missing or out-of-range value is 9. */
export function resolveLinkGridMax(raw: unknown): LinkGridMax {
  return (LINK_GRID_MAX_OPTIONS as readonly unknown[]).includes(raw) ? raw as LinkGridMax : DEFAULT_LINK_GRID_MAX;
}

export function isLinkGridMax(raw: unknown): raw is LinkGridMax {
  return (LINK_GRID_MAX_OPTIONS as readonly unknown[]).includes(raw);
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h.startsWith('[') || h.includes(':')) return true; // IPv6 literal
  if (IPV4.test(h)) return true;
  if (/^0x|^\d+$/.test(h)) return true; // hex or decimal IP forms
  if (!h.includes('.')) return true;
  return false;
}

/**
 * Button link check. Matches Dynamic QR (https, port 443 or none, no user or password)
 * plus the Directory's own rules (500 chars, no spaces or controls, no IP, private or local hosts).
 */
export function validateLinkUrl(raw: unknown): { ok: true; href: string } | { ok: false; message: string } {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, message: 'Enter a link.' };
  if (/[\u0000-\u0020\u007F]/.test(raw)) return { ok: false, message: 'Link cannot contain spaces or line breaks.' };
  if (raw.length > MAX_URL) return { ok: false, message: `Link must be ${MAX_URL} characters or less.` };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, message: 'Enter a full link that starts with https://' };
  }
  if (url.protocol !== 'https:') return { ok: false, message: 'Link must start with https://' };
  if (url.username || url.password) return { ok: false, message: 'Link cannot include a username or password.' };
  if (url.port && url.port !== '443') return { ok: false, message: 'Link cannot use a special port.' };
  if (url.hostname.endsWith('.')) return { ok: false, message: 'Link must point to a public website.' };
  if (isPrivateHost(url.hostname)) return { ok: false, message: 'Link must point to a public website.' };
  if (url.href.length > MAX_URL) return { ok: false, message: `Link must be ${MAX_URL} characters or less.` };
  return { ok: true, href: url.href };
}

function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function plainLabel(raw: unknown): { ok: true; label: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') return { ok: false, message: 'Every link needs a name.' };
  const label = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!label) return { ok: false, message: 'Every link needs a name.' };
  if (label.length > 40) return { ok: false, message: 'Link names must be 40 characters or less.' };
  if (/[<>]/.test(label)) return { ok: false, message: 'Link names must be plain text.' };
  return { ok: true, label };
}

/** Validates the full ordered list of a store's own links. Does not apply the 12-link cap (the server does). */
export function validateStoreLinks(
  input: unknown,
): { ok: true; links: StoreLink[] } | { ok: false; message: string } {
  if (!Array.isArray(input)) return { ok: false, message: 'Links must be a list.' };
  const seen = new Set<string>();
  const links: StoreLink[] = [];
  for (const [index, raw] of input.entries()) {
    const n = index + 1;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: `Link ${n} is not valid.` };
    const row = raw as Record<string, unknown>;
    for (const key of Object.keys(row)) {
      if (!['id', 'label', 'url', 'icon', 'featured', 'startDate', 'endDate'].includes(key)) {
        return { ok: false, message: `Link ${n} has a field that is not allowed.` };
      }
    }
    const label = plainLabel(row.label);
    if (!label.ok) return { ok: false, message: `Link ${n}: ${label.message}` };
    const url = validateLinkUrl(row.url);
    if (!url.ok) return { ok: false, message: `${label.label}: ${url.message}` };
    const icon = row.icon === undefined ? 'standard' : row.icon;
    if (typeof icon !== 'string' || !(LINK_ICONS as readonly string[]).includes(icon)) {
      return { ok: false, message: `${label.label}: choose an icon from the list.` };
    }
    if (row.featured !== undefined && typeof row.featured !== 'boolean') {
      return { ok: false, message: `${label.label}: Featured must be yes or no.` };
    }
    const startDate = row.startDate === undefined || row.startDate === null || row.startDate === '' ? null : row.startDate;
    const endDate = row.endDate === undefined || row.endDate === null || row.endDate === '' ? null : row.endDate;
    if (startDate !== null && (typeof startDate !== 'string' || !isRealDate(startDate))) {
      return { ok: false, message: `${label.label}: the start date is not a real date.` };
    }
    if (endDate !== null && (typeof endDate !== 'string' || !isRealDate(endDate))) {
      return { ok: false, message: `${label.label}: the end date is not a real date.` };
    }
    if (startDate && endDate && endDate < startDate) {
      return { ok: false, message: `${label.label}: the end date is before the start date.` };
    }
    let id = typeof row.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(row.id) ? row.id : '';
    if (!id || seen.has(id)) id = `l${index}${Math.random().toString(36).slice(2, 10)}`;
    seen.add(id);
    links.push({
      id,
      label: label.label,
      url: url.href,
      icon: icon as LinkIcon,
      featured: row.featured === true,
      startDate: startDate as string | null,
      endDate: endDate as string | null,
    });
  }
  return { ok: true, links };
}

export function validateCustomerService(
  input: unknown,
): { ok: true; value: CustomerService } | { ok: false; message: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: 'Customer Service needs a phone and an email.' };
  }
  const row = input as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (key !== 'phone' && key !== 'email') return { ok: false, message: 'Customer Service has a field that is not allowed.' };
  }
  const phone = typeof row.phone === 'string' ? row.phone.trim() : row.phone == null ? '' : null;
  if (phone === null) return { ok: false, message: 'Enter the phone number as text.' };
  if (phone && !/^\+?[0-9][0-9 ().-]{6,24}$/.test(phone)) {
    return { ok: false, message: 'Use a phone number like 1-888-574-4354, or leave it empty.' };
  }
  const emailRaw = typeof row.email === 'string' ? row.email.trim() : row.email == null ? '' : null;
  if (emailRaw === null) return { ok: false, message: 'Enter the email as text.' };
  const email = emailRaw || DEFAULT_CUSTOMER_SERVICE_EMAIL;
  if (email.length > 120 || !/^[^\s@<>]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(email)) {
    return { ok: false, message: 'Enter a valid email address.' };
  }
  return { ok: true, value: { phone, email } };
}

/** Readers: a missing or invalid value falls back to the default phone (1-888-574-4354) and email (support@shiekh.com). A saved empty phone means email only. */
export function resolveCustomerService(raw: unknown): CustomerService {
  const parsed = raw === undefined ? null : validateCustomerService(raw);
  if (parsed && parsed.ok) return parsed.value;
  return { phone: DEFAULT_CUSTOMER_SERVICE_PHONE, email: DEFAULT_CUSTOMER_SERVICE_EMAIL };
}

/** Today's date (YYYY-MM-DD) in the store's time zone. */
export function todayInZone(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}

/**
 * Dates are inclusive. A link ends at the end of its end date in the store's time zone
 * (plan §11 item 4), so on the next local day it is "ended".
 */
export function linkStatus(link: Pick<StoreLink, 'startDate' | 'endDate'>, timeZone: string, now: Date = new Date()): LinkStatus {
  const today = todayInZone(timeZone, now);
  if (link.endDate && today > link.endDate) return 'ended';
  if (link.startDate && today < link.startDate) return 'scheduled';
  return 'active';
}

/** Featured only sets the order: featured first, then the saved order. */
export function orderLinks<T extends { featured: boolean }>(links: T[]): T[] {
  return [...links.filter((l) => l.featured), ...links.filter((l) => !l.featured)];
}

/**
 * The 3-per-row grid. With more items than `max`, the last visible spot is "More".
 * Returns how many items show before "More" and how many are behind it.
 */
export function gridLayout(count: number, rawMax: unknown): { max: LinkGridMax; shown: number; hidden: number; hasMore: boolean } {
  const max = resolveLinkGridMax(rawMax);
  if (count <= max) return { max, shown: count, hidden: 0, hasMore: false };
  return { max, shown: max - 1, hidden: count - (max - 1), hasMore: true };
}

/* ------------------------------------------------------------------ */
/* Company links as blocks + per-store overrides (plan v6 §4.4, P2).    */
/* ------------------------------------------------------------------ */

export const COMPANY_LINK_KEYS = ['app', 'rewards', 'instagram', 'launch', 'card', 'returns'] as const;
export type CompanyLinkKey = (typeof COMPANY_LINK_KEYS)[number];
export const COMPANY_LINK_ICONS: Record<CompanyLinkKey, LinkIcon> = {
  app: 'phone', rewards: 'crown', instagram: 'camera', launch: 'calendar', card: 'card', returns: 'returns',
};

/** One company link as the stores see it (from the six company tiles). */
export interface CompanyLinkDefault {
  key: CompanyLinkKey;
  label: string;
  url: string | null;
  show: boolean;
}

/** A store's change to one company link. Empty = use the company default. */
export interface CompanyOverride {
  hidden?: boolean;
  moved?: boolean;
  label?: string;
  url?: string;
  icon?: LinkIcon;
}

export type CompanyOverrides = Partial<Record<CompanyLinkKey, CompanyOverride>>;

export type ButtonKind = 'review' | 'shop' | 'company' | 'store';

export interface StoreButton {
  ref: string;
  kind: ButtonKind;
  label: string;
  url: string | null;
  icon: LinkIcon;
  featured: boolean;
  hidden: boolean;
  custom: boolean;
  startDate: string | null;
  endDate: string | null;
  status: LinkStatus;
}

export interface LayoutInput {
  reviewUrl: string | null;
  shopVisible: boolean;
  reviewFeatured: boolean;
  company: CompanyLinkDefault[];
  links: StoreLink[];
  order: string[];
  overrides: CompanyOverrides;
  timeZone: string;
  now?: Date;
}

export function isCompanyLinkKey(value: unknown): value is CompanyLinkKey {
  return typeof value === 'string' && (COMPANY_LINK_KEYS as readonly string[]).includes(value);
}

export function validateCompanyOverrides(
  input: unknown,
): { ok: true; overrides: CompanyOverrides } | { ok: false; message: string } {
  if (input === undefined || input === null) return { ok: true, overrides: {} };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, message: 'Company link changes are not valid.' };
  const overrides: CompanyOverrides = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!isCompanyLinkKey(key)) return { ok: false, message: 'That company link does not exist.' };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: `The ${key} change is not valid.` };
    const row = raw as Record<string, unknown>;
    const out: CompanyOverride = {};
    for (const field of Object.keys(row)) {
      if (!['hidden', 'moved', 'label', 'url', 'icon'].includes(field)) return { ok: false, message: `The ${key} change has a field that is not allowed.` };
    }
    if (row.hidden !== undefined) {
      if (typeof row.hidden !== 'boolean') return { ok: false, message: 'Hidden must be yes or no.' };
      if (row.hidden) out.hidden = true;
    }
    if (row.moved !== undefined) {
      if (typeof row.moved !== 'boolean') return { ok: false, message: 'Moved must be yes or no.' };
      if (row.moved) out.moved = true;
    }
    if (row.label !== undefined && row.label !== null && row.label !== '') {
      const label = plainLabel(row.label);
      if (!label.ok) return { ok: false, message: `${key}: ${label.message}` };
      out.label = label.label;
    }
    if (row.url !== undefined && row.url !== null && row.url !== '') {
      const url = validateLinkUrl(row.url);
      if (!url.ok) return { ok: false, message: `${key}: ${url.message}` };
      out.url = url.href;
    }
    if (row.icon !== undefined && row.icon !== null && row.icon !== '') {
      if (typeof row.icon !== 'string' || !(LINK_ICONS as readonly string[]).includes(row.icon)) {
        return { ok: false, message: `${key}: choose an icon from the list.` };
      }
      out.icon = row.icon as LinkIcon;
    }
    if (Object.keys(out).length) overrides[key] = out;
  }
  return { ok: true, overrides };
}

const REF = /^(review|shop|company:[a-z]+|store:[A-Za-z0-9_-]{1,40})$/;

export function validateOrder(input: unknown): { ok: true; order: string[] } | { ok: false; message: string } {
  if (input === undefined || input === null) return { ok: true, order: [] };
  if (!Array.isArray(input) || input.length > 40) return { ok: false, message: 'Order must be a short list.' };
  const seen = new Set<string>();
  for (const ref of input) {
    if (typeof ref !== 'string' || !REF.test(ref) || seen.has(ref)) return { ok: false, message: 'Order has an item that is not valid.' };
    if (ref.startsWith('company:') && !isCompanyLinkKey(ref.slice(8))) return { ok: false, message: 'Order names a company link that does not exist.' };
    seen.add(ref);
  }
  return { ok: true, order: input as string[] };
}

/**
 * The one ordered list used by the admin list, the preview, the 12-button cap and the feed.
 * Buttons not named in `order` go to their default spot. Featured buttons move first.
 * Hidden company links go to the end with hidden = true.
 */
export function buildButtons(input: LayoutInput): StoreButton[] {
  const now = input.now ?? new Date();
  const all: StoreButton[] = [];
  const base = { startDate: null, endDate: null, status: 'active' as LinkStatus, hidden: false, custom: false };
  if (input.reviewUrl) all.push({ ...base, ref: 'review', kind: 'review', label: DEFAULT_REVIEW_LABEL, url: input.reviewUrl, icon: 'star', featured: input.reviewFeatured });
  if (input.shopVisible) all.push({ ...base, ref: 'shop', kind: 'shop', label: DEFAULT_SHOP_LABEL, url: null, icon: 'bag', featured: false });
  for (const row of input.company) {
    if (!row.show || !row.url) continue;
    const o = input.overrides[row.key] ?? {};
    all.push({
      ...base,
      ref: `company:${row.key}`,
      kind: 'company',
      label: o.label ?? row.label,
      url: o.url ?? row.url,
      icon: o.icon ?? COMPANY_LINK_ICONS[row.key],
      featured: false,
      hidden: o.hidden === true,
      custom: !!(o.label || o.url || o.icon || o.moved),
    });
  }
  for (const link of input.links) {
    all.push({
      ref: `store:${link.id}`, kind: 'store', label: link.label, url: link.url, icon: link.icon, featured: link.featured,
      hidden: false, custom: false, startDate: link.startDate, endDate: link.endDate, status: linkStatus(link, input.timeZone, now),
    });
  }
  const byRef = new Map(all.map((b) => [b.ref, b]));
  const placed: string[] = input.order.filter((ref) => byRef.has(ref));
  const defaultRefs = all.map((b) => b.ref);
  defaultRefs.forEach((ref, index) => {
    if (placed.includes(ref)) return;
    let at = 0;
    for (let i = index - 1; i >= 0; i -= 1) {
      const pos = placed.indexOf(defaultRefs[i]);
      if (pos >= 0) { at = pos + 1; break; }
    }
    placed.splice(at, 0, ref);
  });
  const ordered = placed.map((ref) => byRef.get(ref) as StoreButton);
  const visible = orderLinks(ordered.filter((b) => !b.hidden));
  return [...visible, ...ordered.filter((b) => b.hidden)];
}

/** Buttons that count toward the 12: everything listed except hidden company links. */
export function countedButtons(buttons: StoreButton[]): number {
  return buttons.filter((b) => !b.hidden).length;
}

/** Buttons customers see right now: not hidden, not scheduled, not ended. */
export function shownButtons(buttons: StoreButton[]): StoreButton[] {
  return buttons.filter((b) => !b.hidden && b.status === 'active');
}

/** True when the store changed anything, so the feed sends its full button list. */
export function hasStoreLayout(page: { links?: unknown; order?: unknown; companyOverrides?: unknown; reviewFeatured?: unknown } | null): boolean {
  if (!page) return false;
  return (Array.isArray(page.links) && page.links.length > 0)
    || (Array.isArray(page.order) && page.order.length > 0)
    || (!!page.companyOverrides && typeof page.companyOverrides === 'object' && Object.keys(page.companyOverrides).length > 0)
    || page.reviewFeatured === false;
}

/* Undo sentence (plan §4.6): says what "Undo last change" will put back. */
const UNDO_WORDS: Record<string, string> = {
  links: 'the store links',
  order: 'the button order',
  companyOverrides: 'the company link changes for this store',
  reviewFeatured: 'the Featured setting of the review button',
  linkGridMax: 'the visible link spots',
  customerService: 'the Customer Service phone and email',
};

const SINGULAR = ['reviewFeatured'];

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

export function describeUndo(fields: unknown, scope: 'store' | 'settings'): string {
  const keys = Array.isArray(fields)
    ? (fields as unknown[]).filter((f): f is string => typeof f === 'string' && f in UNDO_WORDS)
    : [];
  const words = keys.map((f) => UNDO_WORDS[f]);
  if (words.length === 0) {
    return scope === 'store'
      ? 'Undo will put back the buttons as they were before your last save.'
      : 'Undo will put back these settings as they were before your last save.';
  }
  return `Undo will put back ${joinWords(words)} as ${words.length > 1 || keys.some((k) => SINGULAR.indexOf(k) < 0) ? 'they were' : 'it was'} before your last save.`;
}
