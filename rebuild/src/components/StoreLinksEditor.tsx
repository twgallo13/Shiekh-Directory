import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Calendar, Camera, CreditCard, Crown, Gift, Link2, ShoppingBag, Smartphone, Star, Tag, Trash2, Undo2 } from 'lucide-react';
import { apiFetch, apiPost } from '../lib/api';
import { Dialog, FormField } from './Dialog';
import { useAdminUnsavedChanges } from './admin/AdminUnsavedChanges';
import { LinkGridPreview, type PreviewItem } from './LinkGridPreview';
import {
  LINK_ICONS,
  LINK_ICON_LABELS,
  MAX_LINKS_PER_STORE,
  buildButtons,
  countedButtons,
  describeUndo,
  gridLayout,
  shownButtons,
  validateCompanyOverrides,
  validateLinkUrl,
  type CompanyLinkDefault,
  type CompanyLinkKey,
  type CompanyOverride,
  type CompanyOverrides,
  type CustomerService,
  type LinkIcon,
  type StoreButton,
  type StoreLink,
} from '../lib/storePageLinks';

export const SAVE_CLASH_MESSAGE = 'Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.';

interface StoreLinksEditorProps {
  locationId: string;
  version: number;
  reviewUrl: string | null;
  shopVisible: boolean;
  company: CompanyLinkDefault[];
  links: StoreLink[];
  order: string[];
  companyOverrides: CompanyOverrides;
  reviewFeatured: boolean;
  linkGridMax: number;
  customerService: CustomerService;
  timeZone: string;
  canEdit: boolean;
  canUndo: boolean;
  undoFields?: string[];
  onSaved: () => Promise<void> | void;
}

interface Draft {
  links: StoreLink[];
  order: string[];
  companyOverrides: CompanyOverrides;
  reviewFeatured: boolean;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

const input = 'w-full px-3 py-2 border border-gray-300 rounded-lg min-h-[44px]';
const arrow = 'inline-flex items-center justify-center rounded-lg border min-h-[44px] min-w-[44px]';
const arrowOn = 'border-gray-300 text-gray-800 bg-white';
const arrowOff = 'border-gray-200 text-gray-400 bg-gray-100 cursor-not-allowed';
// Tags wrap their text instead of being cut off (max-w-full + normal wrapping); they never use whitespace-nowrap.
const tag = 'inline-flex max-w-full items-center rounded px-1.5 py-0.5 text-xs font-medium break-words';

const ICON_GLYPHS: Record<LinkIcon, typeof Star> = {
  standard: Link2, star: Star, bag: ShoppingBag, phone: Smartphone, calendar: Calendar, crown: Crown,
  card: CreditCard, camera: Camera, returns: Undo2, gift: Gift, tag: Tag, link: Link2,
};

/** The button's chosen icon (plan §4.5 row summary: icon, name, tags). The name is read by screen readers separately. */
function ButtonIcon({ icon }: { icon: LinkIcon }) {
  const Glyph = ICON_GLYPHS[icon] ?? Link2;
  return <Glyph className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" data-testid={`icon-${icon}`} />;
}

export function StoreLinksEditor(props: StoreLinksEditorProps) {
  const { locationId, version, reviewUrl, shopVisible, company, linkGridMax, customerService, timeZone, canEdit, canUndo, undoFields, onSaved } = props;
  const saved = useMemo<Draft>(() => ({
    links: props.links, order: props.order, companyOverrides: props.companyOverrides, reviewFeatured: props.reviewFeatured,
  }), [props.links, props.order, props.companyOverrides, props.reviewFeatured]);
  const [draft, setDraft] = useState<Draft>(saved);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clash, setClash] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeRef, setRemoveRef] = useState<string | null>(null);
  const addReasonId = useId();

  useEffect(() => {
    setDraft(saved);
    setRowErrors({});
  }, [saved]);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useAdminUnsavedChanges(isDirty);

  const buttons = useMemo(() => buildButtons({
    reviewUrl, shopVisible, company, timeZone,
    links: draft.links, order: draft.order, overrides: draft.companyOverrides, reviewFeatured: draft.reviewFeatured,
  }), [reviewUrl, shopVisible, company, timeZone, draft]);

  const counted = countedButtons(buttons);
  const atLimit = counted >= MAX_LINKS_PER_STORE;
  const shown = shownButtons(buttons);
  const layout = gridLayout(shown.length, linkGridMax);
  const placement = new Map(shown.map((b, i) => [b.ref, !layout.hasMore || i < layout.shown ? 'shown' : 'more']));
  const listed = buttons.filter((b) => !b.hidden);
  const groups: { title: string; rows: StoreButton[] }[] = [
    { title: 'Shown on the page', rows: listed.filter((b) => placement.get(b.ref) === 'shown') },
    { title: 'Under More', rows: listed.filter((b) => placement.get(b.ref) === 'more') },
    { title: 'Not showing now (dates)', rows: listed.filter((b) => b.status !== 'active') },
    { title: 'Hidden on this store', rows: buttons.filter((b) => b.hidden) },
  ];
  const previewItems: PreviewItem[] = shown.map((b) => ({ key: b.ref, label: b.label, featured: b.featured }));

  const setOverride = (key: CompanyLinkKey, patch: Partial<CompanyOverride> | null) => {
    setDraft((d) => {
      const next = { ...d.companyOverrides };
      if (patch === null) delete next[key];
      else {
        const merged: CompanyOverride = { ...(next[key] ?? {}), ...patch };
        for (const k of Object.keys(merged) as (keyof CompanyOverride)[]) {
          if (merged[k] === undefined || merged[k] === '' || merged[k] === false) delete merged[k];
        }
        if (Object.keys(merged).length) next[key] = merged;
        else delete next[key];
      }
      const order = patch === null ? d.order.filter((r) => r !== `company:${key}`) : d.order;
      return { ...d, companyOverrides: next, order };
    });
  };
  const updateLink = (id: string, patch: Partial<StoreLink>) => {
    setDraft((d) => ({ ...d, links: d.links.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  };
  const move = (ref: string, delta: number) => {
    const refs = listed.map((b) => b.ref);
    const i = refs.indexOf(ref);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= refs.length) return;
    [refs[i], refs[j]] = [refs[j], refs[i]];
    const hiddenRefs = buttons.filter((b) => b.hidden).map((b) => b.ref);
    setDraft((d) => {
      const overrides = { ...d.companyOverrides };
      if (ref.startsWith('company:')) {
        const key = ref.slice(8) as CompanyLinkKey;
        overrides[key] = { ...(overrides[key] ?? {}), moved: true };
      }
      return { ...d, order: [...refs, ...hiddenRefs], companyOverrides: overrides };
    });
  };
  const add = () => {
    if (atLimit) return;
    const id = `n${Date.now().toString(36)}`;
    setDraft((d) => ({ ...d, links: [...d.links, { id, label: '', url: 'https://', icon: 'standard', featured: false, startDate: null, endDate: null }] }));
    setEditing(`store:${id}`);
  };

  const send = async (url: string, method: 'PUT' | 'POST', body: Record<string, unknown>, fallback: string) => {
    setSaving(true);
    setError(null);
    setClash(false);
    try {
      const response = method === 'PUT'
        ? await apiFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await apiPost(url, body);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 && payload.error?.code === 'version_conflict') setClash(true);
        else setError(payload.error?.message || fallback);
        return;
      }
      setEditing(null);
      await onSaved();
    } catch {
      setError(fallback);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    const errors: Record<string, string> = {};
    for (const l of draft.links) {
      const ref = `store:${l.id}`;
      if (!l.label.trim()) errors[ref] = 'Give this link a name.';
      else {
        const url = validateLinkUrl(l.url);
        if (!url.ok) errors[ref] = url.message;
        else if (l.startDate && l.endDate && l.endDate < l.startDate) errors[ref] = 'The end date is before the start date.';
      }
    }
    for (const [key, o] of Object.entries(draft.companyOverrides)) {
      const parsed = validateCompanyOverrides({ [key]: o });
      if (!parsed.ok) errors[`company:${key}`] = parsed.message.replace(`${key}: `, '');
    }
    setRowErrors(errors);
    if (Object.keys(errors).length) {
      setError('Fix the buttons marked below, then save.');
      setEditing(Object.keys(errors)[0]);
      return;
    }
    void send(`/api/app/store-pages/${locationId}/links`, 'PUT', {
      expectedVersion: version,
      links: draft.links.map((l) => ({ ...l, startDate: l.startDate || null, endDate: l.endDate || null })),
      order: draft.order,
      companyOverrides: draft.companyOverrides,
      reviewFeatured: draft.reviewFeatured,
    }, 'Couldn\'t save the buttons.');
  };

  const companyDefault = (key: string) => company.find((c) => c.key === key);
  const removing = buttons.find((b) => b.ref === removeRef);

  const renderFields = (b: StoreButton) => {
    const err = rowErrors[b.ref];
    if (b.kind === 'review') {
      return (
        <div className="space-y-2">
          <label className="flex items-center gap-2 min-h-[44px]">
            <input type="checkbox" checked={draft.reviewFeatured} onChange={(e) => setDraft((d) => ({ ...d, reviewFeatured: e.target.checked }))} className="w-5 h-5" />
            <span>Featured (show first)</span>
          </label>
          <p className="text-sm text-gray-600">Change the review link itself in Review link above.</p>
        </div>
      );
    }
    if (b.kind === 'shop') return <p className="text-sm text-gray-600">Shown because this store has a Magento store ID. Change it above.</p>;
    if (b.kind === 'company') {
      const key = b.ref.slice(8) as CompanyLinkKey;
      const def = companyDefault(key);
      const o = draft.companyOverrides[key] ?? {};
      return (
        <div className="space-y-3">
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <label className="flex items-center gap-2 min-h-[44px]">
            <input type="checkbox" checked={o.hidden === true} onChange={(e) => setOverride(key, { hidden: e.target.checked })} className="w-5 h-5" />
            <span>Hide on this store</span>
          </label>
          <p className="text-sm font-medium text-gray-900">Change for this store</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField id={`co-label-${key}-${locationId}`} label="Button name" hint={`Company: ${def?.label ?? ''}`}>
              <input id={`co-label-${key}-${locationId}`} value={o.label ?? ''} placeholder={def?.label} maxLength={40} onChange={(e) => setOverride(key, { label: e.target.value })} className={input} />
            </FormField>
            <FormField id={`co-url-${key}-${locationId}`} label="Link (starts with https://)" hint="Empty = company link">
              <input id={`co-url-${key}-${locationId}`} value={o.url ?? ''} placeholder={def?.url ?? ''} inputMode="url" onChange={(e) => setOverride(key, { url: e.target.value })} className={input} />
            </FormField>
            <FormField id={`co-icon-${key}-${locationId}`} label="Icon">
              <select id={`co-icon-${key}-${locationId}`} value={o.icon ?? ''} onChange={(e) => setOverride(key, { icon: (e.target.value || undefined) as LinkIcon | undefined })} className={input}>
                <option value="">Company icon</option>
                {LINK_ICONS.map((icon) => <option key={icon} value={icon}>{LINK_ICON_LABELS[icon]}</option>)}
              </select>
            </FormField>
          </div>
        </div>
      );
    }
    const id = b.ref.slice(6);
    const l = draft.links.find((x) => x.id === id);
    if (!l) return null;
    return (
      <div className="space-y-3">
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField id={`link-label-${id}`} label="Button name">
            <input id={`link-label-${id}`} value={l.label} maxLength={40} onChange={(e) => updateLink(id, { label: e.target.value })} className={input} />
          </FormField>
          <FormField id={`link-url-${id}`} label="Link (starts with https://)">
            <input id={`link-url-${id}`} value={l.url} inputMode="url" onChange={(e) => updateLink(id, { url: e.target.value })} className={input} />
          </FormField>
          <FormField id={`link-icon-${id}`} label="Icon">
            <select id={`link-icon-${id}`} value={l.icon} onChange={(e) => updateLink(id, { icon: e.target.value as LinkIcon })} className={input}>
              {LINK_ICONS.map((icon) => <option key={icon} value={icon}>{LINK_ICON_LABELS[icon]}</option>)}
            </select>
          </FormField>
          <label className="flex items-center gap-2 min-h-[44px] self-end">
            <input type="checkbox" checked={l.featured} onChange={(e) => updateLink(id, { featured: e.target.checked })} className="w-5 h-5" />
            <span>Featured (show first)</span>
          </label>
          <FormField id={`link-start-${id}`} label="Start date (optional)">
            <input id={`link-start-${id}`} type="date" value={l.startDate ?? ''} onChange={(e) => updateLink(id, { startDate: e.target.value || null })} className={input} />
          </FormField>
          <FormField id={`link-end-${id}`} label="End date (optional)" hint="Hidden after this day ends, store time.">
            <input id={`link-end-${id}`} type="date" value={l.endDate ?? ''} onChange={(e) => updateLink(id, { endDate: e.target.value || null })} className={input} />
          </FormField>
        </div>
      </div>
    );
  };

  const renderRow = (b: StoreButton) => {
    const i = listed.findIndex((x) => x.ref === b.ref);
    const canUp = !b.hidden && i > 0;
    const canDown = !b.hidden && i >= 0 && i < listed.length - 1;
    const open = editing === b.ref;
    const companyKey = b.kind === 'company' ? b.ref.slice(8) as CompanyLinkKey : null;
    const overridden = companyKey ? !!draft.companyOverrides[companyKey] : false;
    return (
      <li key={b.ref} className="rounded-lg border border-gray-200 p-2 sm:p-3" data-testid={`row-${b.ref}`}>
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="sr-only">{LINK_ICON_LABELS[b.icon]}</span>
          <ButtonIcon icon={b.icon} />
          <span className="flex min-w-[5rem] flex-1 flex-col gap-1">
            <span className="min-w-0 max-w-full truncate font-medium text-gray-900">{b.label || 'New link'}</span>
            {(b.featured || (b.custom && !b.hidden) || b.hidden || (b.status === 'scheduled' && !!b.startDate) || b.status === 'ended') && (
              <span className="flex min-w-0 flex-wrap gap-1" data-testid={`tags-${b.ref}`}>
                {b.featured && <span className={`${tag} bg-amber-100 text-amber-900`}><span aria-hidden="true">★ </span>Featured</span>}
                {b.custom && !b.hidden && <span className={`${tag} bg-blue-100 text-blue-900`}>Custom for this store</span>}
                {b.hidden && <span className={`${tag} bg-gray-200 text-gray-900`}>Hidden on this store</span>}
                {b.status === 'scheduled' && b.startDate && <span className={`${tag} bg-gray-200 text-gray-900`}>Starts {shortDate(b.startDate)}</span>}
                {b.status === 'ended' && <span className={`${tag} bg-gray-200 text-gray-900`}>Ended</span>}
              </span>
            )}
          </span>
          {canEdit && (
            <>
              <button type="button" onClick={() => canUp && move(b.ref, -1)} aria-disabled={!canUp} aria-label={`Move ${b.label || 'link'} up`} className={`${arrow} ${canUp ? arrowOn : arrowOff}`}>
                <ArrowUp className="w-4 h-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => canDown && move(b.ref, 1)} aria-disabled={!canDown} aria-label={`Move ${b.label || 'link'} down`} className={`${arrow} ${canDown ? arrowOn : arrowOff}`}>
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setEditing(open ? null : b.ref)} aria-expanded={open} aria-label={`Edit ${b.label || 'link'}`} className={`${arrow} px-3 border-gray-300`}>
                {open ? 'Done' : 'Edit'}
              </button>
            </>
          )}
        </div>
        {canEdit && open && (
          <div className="mt-3 space-y-3">
            {renderFields(b)}
            <div className="flex flex-wrap gap-2">
              {companyKey && overridden && (
                <button type="button" onClick={() => setOverride(companyKey, null)} className="py-2 px-3 border border-gray-300 rounded-lg font-medium min-h-[44px]">Use company default</button>
              )}
              {b.kind === 'store' && (
                <button type="button" onClick={() => setRemoveRef(b.ref)} className="inline-flex items-center gap-1 py-2 px-3 border border-gray-300 rounded-lg font-medium text-red-700 min-h-[44px]">
                  <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove
                </button>
              )}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="space-y-4" aria-labelledby={`store-links-${locationId}`}>
      <div className="flex items-center justify-between gap-3">
        <h4 id={`store-links-${locationId}`} className="font-medium text-gray-900">Buttons on this store's page</h4>
        {canEdit && <p className="text-sm text-gray-600">{counted} of {MAX_LINKS_PER_STORE} buttons</p>}
      </div>
      {clash && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2">
          <p>{SAVE_CLASH_MESSAGE}</p>
          <button type="button" onClick={() => { setClash(false); void onSaved(); }} className="py-2 px-3 border border-amber-400 rounded-lg font-medium min-h-[44px]">Reload</button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {groups.map((g) => g.rows.length > 0 && (
        <div key={g.title} className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">{g.title}</p>
          <ul className="space-y-2">{g.rows.map(renderRow)}</ul>
        </div>
      ))}
      {draft.links.length === 0 && (
        <p className="text-sm text-gray-600">No links added for this store. Use Add a link to add one.</p>
      )}

      {canEdit && (
        <div>
          <button type="button" onClick={add} aria-disabled={atLimit} aria-describedby={atLimit ? addReasonId : undefined} className={`py-2.5 px-4 border rounded-lg font-medium min-h-[44px] ${atLimit ? arrowOff : 'border-gray-300'}`}>
            Add a link
          </button>
          {atLimit && <p id={addReasonId} className="mt-1 text-sm text-gray-700">Remove a button to add another.</p>}
        </div>
      )}

      <LinkGridPreview items={previewItems} max={linkGridMax} customerService={customerService} />

      {canEdit && (isDirty || canUndo) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white p-3 shadow-lg sm:static sm:z-auto sm:border-0 sm:p-0 sm:shadow-none" data-testid="save-bar">
          <p className="mb-2 text-xs text-gray-600">Live within 15 minutes after you save.</p>
          <div className="flex flex-wrap gap-3">
            {isDirty && (
              <>
                <button type="button" onClick={save} disabled={saving} className="flex-1 sm:flex-none py-2.5 px-4 bg-blue-600 text-white rounded-lg font-medium min-h-[44px] disabled:opacity-50">Save</button>
                <button type="button" onClick={() => { setDraft(saved); setRowErrors({}); setError(null); setEditing(null); }} className="flex-1 sm:flex-none py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">Cancel changes</button>
              </>
            )}
            {canUndo && !isDirty && (
              <>
              <p className="w-full text-sm text-gray-700" data-testid="undo-sentence">{describeUndo(undoFields, 'store')}</p>
              <button type="button" onClick={() => void send(`/api/app/store-pages/${locationId}/links/undo`, 'POST', { expectedVersion: version }, 'Couldn\'t undo the change.')} disabled={saving} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
                Undo last change
              </button>
              </>
            )}
          </div>
        </div>
      )}

      <Dialog
        isOpen={removeRef !== null}
        onClose={() => setRemoveRef(null)}
        title="Remove this link?"
        size="sm"
        footer={
          <div className="flex gap-3">
            <button type="button" onClick={() => setRemoveRef(null)} className="flex-1 py-2.5 border border-gray-300 rounded-lg font-medium text-gray-700 min-h-[44px]">Cancel</button>
            <button type="button" onClick={() => { const id = removeRef?.slice(6); setDraft((d) => ({ ...d, links: d.links.filter((l) => l.id !== id), order: d.order.filter((r) => r !== removeRef) })); setRemoveRef(null); setEditing(null); }} className="flex-1 py-2.5 bg-red-600 text-white rounded-lg font-medium min-h-[44px]">Remove</button>
          </div>
        }
      >
        <p className="text-gray-600">Remove “{removing?.label || 'this link'}”? It leaves the page after you choose Save.</p>
      </Dialog>
    </section>
  );
}
