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

/** Readers: missing values fall back to the default email and an empty phone (email only). */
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
