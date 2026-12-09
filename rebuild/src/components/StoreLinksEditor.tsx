import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { apiFetch, apiPost } from '../lib/api';
import { Dialog, FormField } from './Dialog';
import { useAdminUnsavedChanges } from './admin/AdminUnsavedChanges';
import { LinkGridPreview, type PreviewItem } from './LinkGridPreview';
import {
  LINK_ICONS,
  LINK_ICON_LABELS,
  gridLayout,
  linkStatus,
  orderLinks,
  validateLinkUrl,
  type CustomerService,
  type LinkIcon,
  type StoreLink,
} from '../lib/storePageLinks';

interface StoreLinksEditorProps {
  locationId: string;
  version: number;
  links: StoreLink[];
  fixedItems: PreviewItem[];
  linkGridMax: number;
  maxLinks: number;
  customerService: CustomerService;
  timeZone: string;
  canEdit: boolean;
  canUndo: boolean;
  onSaved: () => Promise<void> | void;
}

interface DraftLink {
  id: string;
  label: string;
  url: string;
  icon: LinkIcon;
  featured: boolean;
  startDate: string;
  endDate: string;
}

function toDraft(links: StoreLink[]): DraftLink[] {
  return links.map((l) => ({ ...l, startDate: l.startDate || '', endDate: l.endDate || '' }));
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function StoreLinksEditor(props: StoreLinksEditorProps) {
  const { locationId, version, links, fixedItems, linkGridMax, maxLinks, customerService, timeZone, canEdit, canUndo, onSaved } = props;
  const [draft, setDraft] = useState<DraftLink[]>(() => toDraft(links));
  const [error, setError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);

  useEffect(() => {
    setDraft(toDraft(links));
    setRowErrors({});
  }, [links]);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(toDraft(links));
  useAdminUnsavedChanges(isDirty);

  const room = Math.max(0, maxLinks - fixedItems.length);
  const atLimit = draft.length >= room;

  const previewItems = useMemo<PreviewItem[]>(() => {
    const own = orderLinks(draft)
      .filter((l) => linkStatus({ startDate: l.startDate || null, endDate: l.endDate || null }, timeZone) === 'active')
      .map((l) => ({ key: `own-${l.id}`, label: l.label || 'New link' }));
    return [...fixedItems, ...own];
  }, [draft, fixedItems, timeZone]);

  // Where each saved-order row lands on the page: "Shown on the page" or "Under More".
  const placement = useMemo(() => {
    const ordered = orderLinks(draft).filter((l) => linkStatus({ startDate: l.startDate || null, endDate: l.endDate || null }, timeZone) === 'active');
    const total = fixedItems.length + ordered.length;
    const layout = gridLayout(total, linkGridMax);
    const map: Record<string, 'Shown on the page' | 'Under More'> = {};
    ordered.forEach((l, i) => {
      map[l.id] = !layout.hasMore || fixedItems.length + i < layout.shown ? 'Shown on the page' : 'Under More';
    });
    return map;
  }, [draft, fixedItems.length, linkGridMax, timeZone]);

  const update = (id: string, patch: Partial<DraftLink>) => {
    setDraft((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const move = (index: number, delta: number) => {
    setDraft((rows) => {
      const next = [...rows];
      const target = index + delta;
      if (target < 0 || target >= next.length) return rows;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  const add = () => {
    if (atLimit) return;
    setDraft((rows) => [...rows, { id: `n${Date.now().toString(36)}`, label: '', url: 'https://', icon: 'standard', featured: false, startDate: '', endDate: '' }]);
  };

  const save = async () => {
    const errors: Record<string, string> = {};
    for (const row of draft) {
      if (!row.label.trim()) errors[row.id] = 'Give this link a name.';
      else {
        const url = validateLinkUrl(row.url);
        if (!url.ok) errors[row.id] = url.message;
        else if (row.startDate && row.endDate && row.endDate < row.startDate) errors[row.id] = 'The end date is before the start date.';
      }
    }
    setRowErrors(errors);
    if (Object.keys(errors).length) {
      setError('Fix the links marked below, then save.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/app/store-pages/${locationId}/links`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: version,
          links: draft.map((r) => ({ id: r.id, label: r.label, url: r.url, icon: r.icon, featured: r.featured, startDate: r.startDate || null, endDate: r.endDate || null })),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error?.message || 'Couldn\'t save the links.');
        return;
      }
      await onSaved();
    } catch {
      setError('Couldn\'t save the links.');
    } finally {
      setSaving(false);
    }
  };

  const undo = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await apiPost(`/api/app/store-pages/${locationId}/links/undo`, { expectedVersion: version });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error?.message || 'Couldn\'t undo the change.');
        return;
      }
      await onSaved();
    } catch {
      setError('Couldn\'t undo the change.');
    } finally {
      setSaving(false);
    }
  };

  const removing = draft.find((r) => r.id === removeId);
  const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]';

  return (
    <section className="space-y-4" aria-labelledby={`store-links-${locationId}`}>
      <div className="flex items-center justify-between gap-3">
        <h4 id={`store-links-${locationId}`} className="font-medium text-gray-900">Store links</h4>
        {canEdit && (
          <p className="text-sm text-gray-600">
            {draft.length} of {room} store links used
          </p>
        )}
      </div>
      {canEdit && (
        <p className="text-sm text-gray-600">
          Up to {maxLinks} buttons per store, counting the review, shop and Shiekh buttons. Featured links go first.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {canEdit && (
        <ol className="space-y-3">
          {draft.map((row, index) => {
            const status = linkStatus({ startDate: row.startDate || null, endDate: row.endDate || null }, timeZone);
            const rowError = rowErrors[row.id];
            return (
              <li key={row.id} className="rounded-lg border border-gray-200 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-gray-600">
                    Link {index + 1}
                    {status === 'active' && ` · ${placement[row.id] ?? 'Shown on the page'}`}
                    {status === 'scheduled' && row.startDate && ` · Starts ${shortDate(row.startDate)}`}
                    {status === 'ended' && ' · Ended'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${row.label || 'link'} up`} className="p-2 rounded-lg border border-gray-300 min-h-[44px] min-w-[44px] disabled:opacity-40">
                      <ArrowUp className="w-4 h-4 mx-auto" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => move(index, 1)} disabled={index === draft.length - 1} aria-label={`Move ${row.label || 'link'} down`} className="p-2 rounded-lg border border-gray-300 min-h-[44px] min-w-[44px] disabled:opacity-40">
                      <ArrowDown className="w-4 h-4 mx-auto" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => setRemoveId(row.id)} aria-label={`Remove ${row.label || 'link'}`} className="p-2 rounded-lg border border-gray-300 text-red-700 min-h-[44px] min-w-[44px]">
                      <Trash2 className="w-4 h-4 mx-auto" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField id={`link-label-${row.id}`} label="Button name" error={rowError && !row.label.trim() ? rowError : undefined}>
                    <input id={`link-label-${row.id}`} value={row.label} maxLength={40} onChange={(e) => update(row.id, { label: e.target.value })} className={input} />
                  </FormField>
                  <FormField id={`link-url-${row.id}`} label="Link (starts with https://)" error={rowError && row.label.trim() ? rowError : undefined}>
                    <input id={`link-url-${row.id}`} value={row.url} inputMode="url" onChange={(e) => update(row.id, { url: e.target.value })} className={input} />
                  </FormField>
                  <FormField id={`link-icon-${row.id}`} label="Icon">
                    <select id={`link-icon-${row.id}`} value={row.icon} onChange={(e) => update(row.id, { icon: e.target.value as LinkIcon })} className={input}>
                      {LINK_ICONS.map((icon) => <option key={icon} value={icon}>{LINK_ICON_LABELS[icon]}</option>)}
                    </select>
                  </FormField>
                  <label className="flex items-center gap-2 min-h-[44px] self-end">
                    <input type="checkbox" checked={row.featured} onChange={(e) => update(row.id, { featured: e.target.checked })} className="w-5 h-5" />
                    <span className="text-gray-900">Featured (show first)</span>
                  </label>
                  <FormField id={`link-start-${row.id}`} label="Start date (optional)">
                    <input id={`link-start-${row.id}`} type="date" value={row.startDate} onChange={(e) => update(row.id, { startDate: e.target.value })} className={input} />
                  </FormField>
                  <FormField id={`link-end-${row.id}`} label="End date (optional)" hint="Hidden after this day ends, store time.">
                    <input id={`link-end-${row.id}`} type="date" value={row.endDate} onChange={(e) => update(row.id, { endDate: e.target.value })} className={input} />
                  </FormField>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {canEdit && (
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={add} disabled={atLimit} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px] disabled:opacity-50">
            Add link
          </button>
          <button type="button" onClick={() => void save()} disabled={!isDirty || saving} className="py-2.5 px-4 bg-blue-600 text-white rounded-lg font-medium min-h-[44px] disabled:opacity-50">
            Save links
          </button>
          {isDirty && (
            <button type="button" onClick={() => { setDraft(toDraft(links)); setRowErrors({}); setError(null); }} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
              Cancel changes
            </button>
          )}
          {canUndo && !isDirty && (
            <button type="button" onClick={() => void undo()} disabled={saving} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
              Undo last change
            </button>
          )}
        </div>
      )}
      {canEdit && atLimit && <p className="text-sm text-gray-600">Remove a button to add another.</p>}
      {canEdit && <p className="text-sm text-gray-600">Live within 15 minutes after you save.</p>}

      <LinkGridPreview items={previewItems} max={linkGridMax} customerService={customerService} />

      <Dialog
        isOpen={removeId !== null}
        onClose={() => setRemoveId(null)}
        title="Remove this link?"
        size="sm"
        footer={
          <div className="flex gap-3">
            <button type="button" onClick={() => setRemoveId(null)} className="flex-1 py-2.5 border border-gray-300 rounded-lg font-medium text-gray-700 min-h-[44px]">Cancel</button>
            <button type="button" onClick={() => { setDraft((rows) => rows.filter((r) => r.id !== removeId)); setRemoveId(null); }} className="flex-1 py-2.5 bg-red-600 text-white rounded-lg font-medium min-h-[44px]">Remove</button>
          </div>
        }
      >
        <p className="text-gray-600">Remove “{removing?.label || 'this link'}”? It leaves the page after you choose Save links.</p>
      </Dialog>
    </section>
  );
}
