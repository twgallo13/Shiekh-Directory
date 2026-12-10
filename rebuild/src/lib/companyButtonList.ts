import { COMPANY_TILE_KEYS, COMPANY_TILE_ORDER, COMPANY_TILE_LABELS, type StorePageTileDefaults } from '../constants/storePage';
import { savedCompanyTileUrl } from './storePageValidation';
import { COMPANY_LINK_ICONS, DEFAULT_REVIEW_LABEL, DEFAULT_SHOP_LABEL, type LinkIcon } from './storePageLinks';

export const REVIEW_PLACEHOLDER_LABEL = 'Store review link (set on each store)';

export type CompanyButtonState = 'per-store' | 'on' | 'off';

export interface CompanyButtonRow {
  key: 'review' | 'shop' | (typeof COMPANY_TILE_KEYS)[number];
  label: string;
  icon: LinkIcon;
  /** Review and shop are set on each store, so they are locked here. */
  locked: boolean;
  state: CompanyButtonState;
  /** Plain reason when a company link is off. */
  note: string | null;
}

/**
 * All stores: the read-only company button list (plan §4.4 line 102).
 * Review placeholder, shop, then the six company tiles in the fixed COMPANY_TILE_ORDER.
 * A company link is "on" only when it is shown and has a saved link, the same rule the public feed uses.
 */
export function buildCompanyButtonList(tiles: StorePageTileDefaults): CompanyButtonRow[] {
  const rows: CompanyButtonRow[] = [
    { key: 'review', label: REVIEW_PLACEHOLDER_LABEL, icon: 'star', locked: true, state: 'per-store', note: null },
    { key: 'shop', label: DEFAULT_SHOP_LABEL, icon: 'bag', locked: true, state: 'per-store', note: 'Shows on stores that have a Magento store ID.' },
  ];
  const keys = [...COMPANY_TILE_KEYS].sort((a, b) => COMPANY_TILE_ORDER[a] - COMPANY_TILE_ORDER[b]);
  for (const key of keys) {
    const row = tiles[key];
    const hasLink = !!savedCompanyTileUrl(key, row);
    const on = row.show === true && hasLink;
    let note: string | null = null;
    if (!on) {
      if (row.show === true) note = 'No link saved yet';
      else if (!hasLink) note = 'Turned off, and no link saved yet';
      else note = 'Turned off';
    }
    rows.push({ key, label: row.label || COMPANY_TILE_LABELS[key], icon: COMPANY_LINK_ICONS[key], locked: false, state: on ? 'on' : 'off', note });
  }
  return rows;
}

/**
 * The preview shows the same list without the company links that are off (customers do not see them).
 * The review placeholder cell uses the customer label "Review us" (Marge acceptance item 3: the preview shows only what customers see).
 */
export function companyPreviewRows(rows: CompanyButtonRow[]): CompanyButtonRow[] {
  return rows
    .filter((r) => r.state !== 'off')
    .map((r) => (r.key === 'review' ? { ...r, label: DEFAULT_REVIEW_LABEL } : r));
}
