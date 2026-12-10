import { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { COMPANY_TILE_KEYS, COMPANY_TILE_LABELS, type StorePageTileDefaults } from '../constants/storePage';
import type { CustomerService } from '../lib/storePageLinks';
import { CompanyButtonList } from './CompanyButtonList';

interface ViewPayload {
  tiles: StorePageTileDefaults;
  findStoreUrl: string | null;
  defaultStoreImageUrl: string | null;
  linkGridMax?: number;
  customerService?: CustomerService;
}

const CS_FALLBACK: CustomerService = { phone: '', email: 'support@shiekh.com' };

export const STEWARD_VIEW_ONLY_MESSAGE = 'View only. Only Admins can change these settings.';

/** One read-only line: label above, value below (plain text, never an input). */
function Row({ label, value, notSet = 'Not set' }: { label: string; value: string | null | undefined; notSet?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-gray-700">{label}</dt>
      <dd className="text-gray-900 break-words">{value ? value : <span className="text-gray-500">{notSet}</span>}</dd>
    </div>
  );
}

/**
 * All stores for Stewards: the same screen Admins see, view only.
 * No inputs, dropdowns, checkboxes, Save or Undo; every value is plain text. It reads the Admin/Steward
 * view route, never the Admin-only one, and has no way to send a change.
 */
export function StorePageDefaultsReadOnly({ getIdToken }: { getIdToken: () => Promise<string> }) {
  const [data, setData] = useState<ViewPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await getIdToken();
      const response = await fetch('/api/app/store-page-defaults-view', { headers: { Authorization: `Bearer ${token}` } });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error?.message || 'Couldn\'t load store landing page defaults.');
        return;
      }
      setData(payload.data);
      setError(null);
    } catch {
      setError('Couldn\'t load store landing page defaults.');
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-600" role={error ? 'alert' : undefined}>{error || 'Loading store landing page defaults...'}</p>
        {error && <button type="button" onClick={() => void load()} className="py-2 px-3 border border-gray-300 rounded-lg font-medium min-h-[44px]">Try again</button>}
      </div>
    );
  }

  const max = data.linkGridMax ?? 9;
  const cs = data.customerService ?? CS_FALLBACK;
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4 lg:p-6 space-y-4" data-testid="store-defaults-readonly">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Store landing page defaults</h2>
        <p className="text-sm font-medium text-gray-900" data-testid="steward-view-only">{STEWARD_VIEW_ONLY_MESSAGE}</p>
        <p className="text-sm text-gray-600">Six company links shown on every store page. Each store can hide, change or move them for that store only. The shop button is not here; each store gets it from its Magento store ID.</p>
      </div>
      <section className="border border-gray-200 rounded-lg p-3 space-y-3" aria-labelledby="store-page-settings-title">
        <div>
          <h3 id="store-page-settings-title" className="font-medium text-gray-900">Link spots and Customer Service</h3>
          <p className="text-sm text-gray-600">Applies to every store page. Buttons show 3 per row; extra buttons go behind a More button.</p>
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          <Row label="Visible link spots" value={`${max} spots (${max / 3} ${max === 3 ? 'row' : 'rows'})`} />
          <Row label="Customer Service phone" value={cs.phone} notSet="Not set (email only)" />
          <Row label="Customer Service email" value={cs.email} />
        </dl>
      </section>
      <CompanyButtonList tiles={data.tiles} linkGridMax={max} customerService={cs} canChange={false} />
      <div className="space-y-4">
        <dl className="border border-gray-200 rounded-lg p-3 space-y-2">
          <Row label="Find-a-store page URL" value={data.findStoreUrl} />
        </dl>
        <dl className="border border-gray-200 rounded-lg p-3 space-y-2">
          <Row label="Default store image URL" value={data.defaultStoreImageUrl} />
        </dl>
        {COMPANY_TILE_KEYS.map((key) => {
          const row = data.tiles[key];
          return (
            <div key={key} className="border border-gray-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium text-gray-900">{row.label || COMPANY_TILE_LABELS[key]}</h3>
                <span className="inline-flex items-center gap-1 text-sm text-gray-500">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  Company link
                </span>
              </div>
              <dl className="space-y-2">
                <Row label="Label" value={row.label} />
                {key === 'app' ? (
                  <>
                    <Row label="App Store link" value={data.tiles.app.iosUrl} />
                    <Row label="Google Play link" value={data.tiles.app.androidUrl} />
                  </>
                ) : (
                  <Row label="URL" value={'url' in row ? row.url : ''} />
                )}
                <Row label="Show on the store landing page" value={row.show ? 'On' : 'Off'} />
              </dl>
            </div>
          );
        })}
      </div>
      <div className="rounded-lg border border-dashed border-gray-300 p-4">
        <p className="font-medium text-gray-900">Company default image · Set by Shiekh</p>
        <p className="text-sm text-gray-600">The image file stays at the default store image URL. Leave that field blank and the public feed omits it.</p>
      </div>
    </div>
  );
}
