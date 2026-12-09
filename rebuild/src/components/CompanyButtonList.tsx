import { useMemo } from 'react';
import { Lock } from 'lucide-react';
import type { StorePageTileDefaults } from '../constants/storePage';
import { buildCompanyButtonList, companyPreviewRows } from '../lib/companyButtonList';
import { type CustomerService } from '../lib/storePageLinks';
import { ButtonIcon } from './ButtonIcon';
import { LinkGridPreview, type PreviewItem } from './LinkGridPreview';

interface CompanyButtonListProps {
  tiles: StorePageTileDefaults;
  linkGridMax: number;
  customerService: CustomerService;
  /** False for Stewards, who see this screen view-only: drops the "use the six links below" hint. */
  canChange?: boolean;
}

const tag = 'inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium break-words';

/**
 * All stores: read-only combined button list and its preview (plan §4.4 line 102, smaller option).
 * No reorder and no Featured here: those would need new company-wide fields.
 */
export function CompanyButtonList({ tiles, linkGridMax, customerService, canChange = true }: CompanyButtonListProps) {
  const rows = useMemo(() => buildCompanyButtonList(tiles), [tiles]);
  const previewItems: PreviewItem[] = useMemo(() => companyPreviewRows(rows).map((r) => ({ key: r.key, label: r.label, icon: r.icon })), [rows]);
  return (
    <section className="border border-gray-200 rounded-lg p-3 space-y-4" aria-labelledby="company-button-list-title">
      <div>
        <h3 id="company-button-list-title" className="font-medium text-gray-900">Buttons on every store page</h3>
        <p className="text-sm text-gray-600">View only. This is the order customers see. Company links marked Off do not show on any store page and are left out of the preview. {canChange ? 'To change a company link, use the six links below. ' : ''}Each store can also add its own links and hide or move these.</p>
      </div>
      <ul data-testid="company-button-list" className="space-y-2">
        {rows.map((r) => (
          <li key={r.key} className={`rounded-lg border border-gray-200 p-2 sm:p-3 ${r.state === 'off' ? 'bg-gray-50' : ''}`} data-testid={`company-row-${r.key}`}>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <ButtonIcon icon={r.icon} />
              <span className="flex min-w-[5rem] flex-1 flex-col gap-1">
                <span className="min-w-0 max-w-full font-medium text-gray-900 break-words">{r.label}</span>
                {r.key !== 'shop' && (
                  <span className="flex min-w-0 flex-wrap gap-1" data-testid={`company-tags-${r.key}`}>
                    {r.key === 'review' && (
                      <span className={`${tag} bg-gray-200 text-gray-900`}>
                        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        Locked
                      </span>
                    )}
                    {r.state === 'on' && <span className={`${tag} bg-green-100 text-green-900`}>On</span>}
                    {r.state === 'off' && <span className={`${tag} bg-gray-200 text-gray-900`}>Off</span>}
                  </span>
                )}
                {r.note && <span className="text-sm text-gray-600">{r.note}</span>}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <LinkGridPreview items={previewItems} max={linkGridMax} customerService={customerService} />
    </section>
  );
}
