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
  /** R5: the All stores preview follows the dropdown before Save. */
  onMaxChange?: (max: number) => void;
}

/** Admin only (All stores): link spots and Customer Service. */
export const SETTINGS_SAVED_MESSAGE = 'Saved. Live within 15 minutes.';

export function StorePageSettingsPanel({ version, linkGridMax, customerService, canUndo, undoFields, getIdToken, onSaved, onMaxChange }: StorePageSettingsPanelProps) {
  const [max, setMax] = useState(String(linkGridMax));
  const [phone, setPhone] = useState(customerService.phone);
  const [email, setEmail] = useState(customerService.email);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);

  useEffect(() => {
    onMaxChange?.(Number(max));
  }, [max, onMaxChange]);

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
    setSavedNote(false);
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
      setSavedNote(true);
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
        <FormField id="link-grid-max" label="Visible link spots" hint="Standard setting: 9.">
          <select id="link-grid-max" value={max} onChange={(e) => { setMax(e.target.value); setSavedNote(false); }} aria-describedby="link-grid-max-effect" className={input}>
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
      <p id="link-grid-max-effect" className="text-sm text-gray-700" data-testid="link-grid-max-effect">
        This changes every store page.{max !== String(linkGridMax) ? ` Stores with more than ${max} links will show a More button. The preview below shows ${max} spots; nothing changes until you save.` : ''}
      </p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={save} disabled={!isDirty || saving} aria-describedby="settings-save-what" className="py-2.5 px-4 bg-blue-600 text-white rounded-lg font-medium min-h-[44px] disabled:opacity-50">
          Save link spots and Customer Service
        </button>
        <p id="settings-save-what" className="w-full text-sm text-gray-600 sm:w-auto sm:self-center">Saves only this box. The company links below have their own Save button.</p>
        {isDirty && (
          <button type="button" onClick={() => { setMax(String(linkGridMax)); setPhone(customerService.phone); setEmail(customerService.email); setError(null); }} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
            Cancel changes
          </button>
        )}
        {savedNote && !isDirty && !error && <p role="status" className="w-full text-sm font-medium text-green-800" data-testid="settings-saved-status">{SETTINGS_SAVED_MESSAGE}</p>}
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
