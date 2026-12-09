import { useEffect, useState } from 'react';
import { FormField } from './Dialog';
import { useAdminUnsavedChanges } from './admin/AdminUnsavedChanges';
import { LINK_GRID_MAX_OPTIONS, describeUndo, validateCustomerService, type CustomerService } from '../lib/storePageLinks';

interface StorePageSettingsPanelProps {
  version: number;
  linkGridMax: number;
  customerService: CustomerService;
  canUndo: boolean;
  undoFields?: string[];
  getIdToken: () => Promise<string>;
  onSaved: () => Promise<void> | void;
}

/** Admin only (All stores): link spots and Customer Service. */
export function StorePageSettingsPanel({ version, linkGridMax, customerService, canUndo, undoFields, getIdToken, onSaved }: StorePageSettingsPanelProps) {
  const [max, setMax] = useState(String(linkGridMax));
  const [phone, setPhone] = useState(customerService.phone);
  const [email, setEmail] = useState(customerService.email);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMax(String(linkGridMax));
    setPhone(customerService.phone);
    setEmail(customerService.email);
  }, [linkGridMax, customerService.phone, customerService.email]);

  const isDirty = max !== String(linkGridMax) || phone !== customerService.phone || email !== customerService.email;
  useAdminUnsavedChanges(isDirty);

  const send = async (url: string, body: Record<string, unknown>, fallback: string) => {
    setSaving(true);
    setError(null);
    try {
      const token = await getIdToken();
      const response = await fetch(url, {
        method: url.endsWith('/undo') ? 'POST' : 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error?.message || fallback);
        return;
      }
      await onSaved();
    } catch {
      setError(fallback);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    const cs = validateCustomerService({ phone, email });
    if (!cs.ok) {
      setError(cs.message);
      return;
    }
    const body: Record<string, unknown> = { expectedVersion: version };
    if (max !== String(linkGridMax)) body.linkGridMax = Number(max);
    if (phone !== customerService.phone || email !== customerService.email) body.customerService = cs.value;
    void send('/api/app/admin/store-page-settings', body, 'Couldn\'t save the settings.');
  };

  const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]';
  return (
    <section className="border border-gray-200 rounded-lg p-3 space-y-3" aria-labelledby="store-page-settings-title">
      <div>
        <h3 id="store-page-settings-title" className="font-medium text-gray-900">Link spots and Customer Service</h3>
        <p className="text-sm text-gray-600">Applies to every store page. Buttons show 3 per row; extra buttons go behind a More button.</p>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField id="link-grid-max" label="Visible link spots" hint="Starts at 9.">
          <select id="link-grid-max" value={max} onChange={(e) => setMax(e.target.value)} className={input}>
            {LINK_GRID_MAX_OPTIONS.map((n) => <option key={n} value={String(n)}>{n} spots ({n / 3} {n === 3 ? 'row' : 'rows'})</option>)}
          </select>
        </FormField>
        <FormField id="cs-phone" label="Customer Service phone" hint="Leave empty to show email only.">
          <input id="cs-phone" value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} className={input} />
        </FormField>
        <FormField id="cs-email" label="Customer Service email">
          <input id="cs-email" value={email} inputMode="email" onChange={(e) => setEmail(e.target.value)} className={input} />
        </FormField>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={save} disabled={!isDirty || saving} className="py-2.5 px-4 bg-blue-600 text-white rounded-lg font-medium min-h-[44px] disabled:opacity-50">
          Save settings
        </button>
        {isDirty && (
          <button type="button" onClick={() => { setMax(String(linkGridMax)); setPhone(customerService.phone); setEmail(customerService.email); setError(null); }} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
            Cancel changes
          </button>
        )}
        {canUndo && !isDirty && (
          <p className="w-full text-sm text-gray-700" data-testid="undo-sentence">{describeUndo(undoFields, 'settings')}</p>
        )}
        {canUndo && !isDirty && (
          <button type="button" onClick={() => void send('/api/app/admin/store-page-settings/undo', { expectedVersion: version }, 'Couldn\'t undo the change.')} disabled={saving} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
            Undo last change
          </button>
        )}
      </div>
    </section>
  );
}
