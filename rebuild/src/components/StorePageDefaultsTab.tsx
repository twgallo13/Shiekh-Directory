import { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { COMPANY_TILE_KEYS, COMPANY_TILE_LABELS, type CompanyTileKey, type StorePageTileDefaults } from '../constants/storePage';
import { validateDefaultStoreImageUrl, validateFindStoreUrl } from '../lib/storePageValidation';
import { Dialog } from './Dialog';
import { useAdminUnsavedChanges } from './admin/AdminUnsavedChanges';
import { ImageUpload } from './ImageUpload';
import { apiPost } from '../lib/api';
import { StorePageSettingsPanel } from './StorePageSettingsPanel';
import { CompanyButtonList } from './CompanyButtonList';
import type { CustomerService } from '../lib/storePageLinks';

interface DefaultsPayload {
  version: number;
  updatedAt: string | null;
  tiles: StorePageTileDefaults;
  findStoreUrl: string | null;
  defaultStoreImageUrl: string | null;
  linkGridMax?: number;
  customerService?: CustomerService;
  canUndoSettings?: boolean;
  canUndoImage?: boolean;
  undoFields?: string[];
  defaultImage: { source: string; label: string };
  logoUrl?: string | null;
  defaultStoreImageAssetUrl?: string | null;
}

const CS_FALLBACK: CustomerService = { phone: '', email: 'support@shiekh.com' };

export function StorePageDefaultsTab({ getIdToken }: { getIdToken: () => Promise<string> }) {
  const [defaults, setDefaults] = useState<DefaultsPayload | null>(null);
  const [draft, setDraft] = useState<StorePageTileDefaults | null>(null);
  const [findStoreUrl, setFindStoreUrl] = useState('');
  const [defaultStoreImageUrl, setDefaultStoreImageUrl] = useState('');
  const [findError, setFindError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [previewMax, setPreviewMax] = useState<number | null>(null);

  const isDirty = Boolean(defaults && draft && (
    JSON.stringify(draft) !== JSON.stringify(defaults.tiles)
    || findStoreUrl !== (defaults.findStoreUrl || '')
    || defaultStoreImageUrl !== (defaults.defaultStoreImageUrl || '')
  ));
  useAdminUnsavedChanges(isDirty);

  function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += String.fromCharCode.apply(null, Array.from(chunk));
    }
    return btoa(binary);
  }

  const uploadLogo = async (file: File) => {
    if (!defaults) return;
    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const response = await apiPost('/api/app/store-page-assets/company/logo', {
      imageData: base64,
      expectedVersion: defaults.version,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error?.message || 'Failed to upload logo');
    }
    await load();
  };

  const uploadDefaultImage = async (file: File) => {
    if (!defaults) return;
    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const response = await apiPost('/api/app/store-page-assets/company/default-image', {
      imageData: base64,
      expectedVersion: defaults.version,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error?.message || 'Failed to upload default image');
    }
    await load();
  };

  const undoImage = async () => {
    if (!defaults) return;
    setSaving(true);
    setError(null);
    try {
      const response = await apiPost('/api/app/store-page-assets/company/undo-last-image', {
        expectedVersion: defaults.version,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || 'Failed to undo image change');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to undo image change');
    } finally {
      setSaving(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const token = await getIdToken();
      const response = await fetch('/api/app/admin/store-page-defaults', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error?.message || 'Couldn\'t load store landing page defaults.');
        return;
      }
      setDefaults(payload.data);
      setDraft(structuredClone(payload.data.tiles));
      setFindStoreUrl(payload.data.findStoreUrl || '');
      setDefaultStoreImageUrl(payload.data.defaultStoreImageUrl || '');
      setFindError(null);
      setImageError(null);
      setError(null);
    } catch {
      setError('Couldn\'t load store landing page defaults.');
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load]);

  // After the settings box saves, refresh the version and settings but keep any tile edits.
  const refreshSettings = useCallback(async () => {
    try {
      const token = await getIdToken();
      const response = await fetch('/api/app/admin/store-page-defaults', { headers: { Authorization: `Bearer ${token}` } });
      const payload = await response.json();
      if (response.ok) setDefaults(payload.data);
    } catch {
      setError('Couldn\'t reload store landing page settings.');
    }
  }, [getIdToken]);

  const save = async () => {
    if (!defaults || !draft) return;
    setSaving(true);
    setError(null);
    setSavedNote(false);
    try {
      const token = await getIdToken();
      const response = await fetch('/api/app/admin/store-page-defaults', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: defaults.version,
          tiles: draft,
          findStoreUrl,
          defaultStoreImageUrl,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error?.message || 'Couldn\'t save store landing page defaults.');
        return;
      }
      setConfirming(false);
      await load();
      setSavedNote(true);
    } catch {
      setError('Couldn\'t save store landing page defaults.');
    } finally {
      setSaving(false);
    }
  };

  const findLinkError = (value: string): string | null => {
    const parsed = validateFindStoreUrl(value);
    return parsed.ok ? null : parsed.message;
  };
  const imageLinkError = (value: string): string | null => {
    const parsed = validateDefaultStoreImageUrl(value);
    return parsed.ok ? null : parsed.message;
  };

  const requestSave = () => {
    const nextFindError = findLinkError(findStoreUrl);
    const nextImageError = imageLinkError(defaultStoreImageUrl);
    setFindError(nextFindError);
    setImageError(nextImageError);
    if (nextFindError || nextImageError) return;
    setConfirming(true);
  };

  const update = (key: CompanyTileKey, field: string, value: string | boolean) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        [key]: { ...current[key], [field]: value },
      };
    });
  };

  if (!draft || !defaults) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-600" role={error ? 'alert' : undefined}>{error || 'Loading store landing page defaults...'}</p>
        {error && <button type="button" onClick={() => void load()} className="py-2 px-3 border border-gray-300 rounded-lg font-medium min-h-[44px]">Try again</button>}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4 lg:p-6 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Store landing page defaults</h2>
        <p className="text-sm text-gray-600">Six company links shown on every store page. Each store can hide, change or move them for that store only. The shop button is not here; each store gets it from its Magento store ID.</p>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <StorePageSettingsPanel
        version={defaults.version}
        linkGridMax={defaults.linkGridMax ?? 9}
        customerService={defaults.customerService ?? CS_FALLBACK}
        canUndo={defaults.canUndoSettings === true}
        undoFields={defaults.undoFields}
        getIdToken={getIdToken}
        onSaved={refreshSettings}
        onMaxChange={setPreviewMax}
      />
      <CompanyButtonList tiles={draft} linkGridMax={previewMax ?? defaults.linkGridMax ?? 9} customerService={defaults.customerService ?? CS_FALLBACK} />
      <div className="space-y-4">
        <ImageUpload
          label="Company logo"
          currentUrl={defaults.logoUrl || null}
          onUpload={uploadLogo}
          maxSizeMb={2}
          disabled={saving}
        />
        <ImageUpload
          label="Default store image"
          currentUrl={defaults.defaultStoreImageAssetUrl || defaults.defaultStoreImageUrl || null}
          onUpload={uploadDefaultImage}
          maxSizeMb={5}
          disabled={saving}
        />
        {defaults.canUndoImage && (
          <button
            type="button"
            onClick={() => void undoImage()}
            disabled={saving}
            className="py-2 px-4 border border-gray-300 rounded-lg font-medium text-gray-700 hover:bg-gray-50 min-h-[44px] disabled:bg-gray-100 disabled:text-gray-400"
          >
            Undo last image change
          </button>
        )}
        <div className="border border-gray-200 rounded-lg p-3 space-y-2">
          <label className="block text-sm text-gray-700" htmlFor="find-store-url">Find-a-store page URL</label>
          <input
            id="find-store-url"
            value={findStoreUrl}
            onChange={(event) => {
              setFindStoreUrl(event.target.value);
              setFindError(null);
            }}
            onBlur={() => setFindError(findLinkError(findStoreUrl))}
            aria-invalid={!!findError}
            aria-describedby={findError ? 'find-store-url-error' : 'find-store-url-help'}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]"
          />
          <p id="find-store-url-help" className="text-sm text-gray-500">Optional https link. The public feed includes it only after you save one.</p>
          {!findStoreUrl && <p className="text-sm text-gray-500">Not set</p>}
          {findError && <p id="find-store-url-error" className="text-sm text-red-600" role="alert">{findError}</p>}
        </div>
        <div className="border border-gray-200 rounded-lg p-3 space-y-2">
          <label className="block text-sm text-gray-700" htmlFor="default-store-image-url">Default store image URL</label>
          <input
            id="default-store-image-url"
            value={defaultStoreImageUrl}
            onChange={(event) => {
              setDefaultStoreImageUrl(event.target.value);
              setImageError(null);
            }}
            onBlur={() => setImageError(imageLinkError(defaultStoreImageUrl))}
            aria-invalid={!!imageError}
            aria-describedby={imageError ? 'default-store-image-url-error' : 'default-store-image-url-help'}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]"
          />
          <p id="default-store-image-url-help" className="text-sm text-gray-500">Optional https link to the image file. The public feed includes it only after you save one.</p>
          {!defaultStoreImageUrl && <p className="text-sm text-gray-500">Not set</p>}
          {imageError && <p id="default-store-image-url-error" className="text-sm text-red-600" role="alert">{imageError}</p>}
        </div>
        {COMPANY_TILE_KEYS.map((key) => {
          const row = draft[key];
          return (
            <div key={key} className="border border-gray-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium text-gray-900">{defaults.tiles[key]?.label || COMPANY_TILE_LABELS[key]}</h3>
                <span className="inline-flex items-center gap-1 text-sm text-gray-500">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  Company link
                </span>
              </div>
              <label className="block text-sm text-gray-700" htmlFor={`tile-${key}-label`}>Label</label>
              <input
                id={`tile-${key}-label`}
                value={row.label}
                onChange={(event) => update(key, 'label', event.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]"
              />
              {key === 'app' ? (
                <>
                  <label className="block text-sm text-gray-700" htmlFor="tile-app-ios">App Store link</label>
                  <input id="tile-app-ios" value={draft.app.iosUrl || ''} onChange={(event) => update('app', 'iosUrl', event.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]" />
                  <label className="block text-sm text-gray-700" htmlFor="tile-app-android">Google Play link</label>
                  <input id="tile-app-android" value={draft.app.androidUrl || ''} onChange={(event) => update('app', 'androidUrl', event.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]" />
                  {!draft.app.iosUrl && !draft.app.androidUrl && <p className="text-sm text-gray-500">Not set</p>}
                  <p className="text-sm text-gray-500">Hidden on the public page until an App Store or Google Play link is saved.</p>
                </>
              ) : (
                <>
                  <label className="block text-sm text-gray-700" htmlFor={`tile-${key}-url`}>URL</label>
                  <input
                    id={`tile-${key}-url`}
                    value={'url' in row ? (row.url || '') : ''}
                    onChange={(event) => update(key, 'url', event.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]"
                  />
                  {'url' in row && !row.url && <p className="text-sm text-gray-500">Not set</p>}
                </>
              )}
              <label className="inline-flex items-center gap-2 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={row.show}
                  className="w-5 h-5"
                  onChange={(event) => update(key, 'show', event.target.checked)}
                  aria-label={`Show ${COMPANY_TILE_LABELS[key]}`}
                />
                Show on the store landing page
              </label>
            </div>
          );
        })}
      </div>
      <div className="rounded-lg border border-dashed border-gray-300 p-4">
        <p className="font-medium text-gray-900">Company default image · Set by Shiekh</p>
        <p className="text-sm text-gray-600">The image file stays at the default store image URL. Leave that field blank and the public feed omits it.</p>
      </div>
      <button
        type="button"
        onClick={requestSave}
        aria-describedby="defaults-save-what"
        className="min-h-[44px] px-4 rounded-lg bg-blue-600 text-white font-medium"
      >
        Save company links
      </button>
      <p id="defaults-save-what" className="text-sm text-gray-600">Saves the six company links, the Find-a-store page URL and the default store image URL. Link spots and Customer Service are saved in their own box above.</p>
      {savedNote && !isDirty && !error && <p role="status" className="text-sm font-medium text-green-800" data-testid="defaults-saved-status">Saved. Live within 15 minutes.</p>}
      <Dialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title="Save company links"
        size="sm"
        footer={
          <div className="flex gap-3">
            <button type="button" onClick={() => setConfirming(false)} className="flex-1 py-2.5 border border-gray-300 rounded-lg min-h-[44px]">Cancel</button>
            <button type="button" onClick={() => void save()} disabled={saving} className="flex-1 py-2.5 bg-blue-600 text-white rounded-lg min-h-[44px]">Yes, save</button>
          </div>
        }
      >
        <p className="text-gray-600">Save these company tiles for every store landing page? This is written to the change log.</p>
      </Dialog>
    </div>
  );
}
