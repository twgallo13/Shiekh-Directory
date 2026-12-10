import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { ButtonIcon } from './ButtonIcon';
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

export const SAVED_MESSAGE = 'Saved. Live within 15 minutes.';
export const FEATURED_UP_REASON = 'Featured links always come first. Turn off Featured on the link above to move this above it.';
export const FEATURED_DOWN_REASON = 'Featured links always come first. Turn off Featured on this link to move it below the others.';
export const DATED_ROW_NOTE = 'Shows by its dates. Its spot is kept for when it shows.';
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
  /** R4: height (px) of the fixed phone Save bar while it shows, 0 when it does not, so the page can add room after its last item. */
  onSaveBarHeight?: (height: number) => void;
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

export function StoreLinksEditor(props: StoreLinksEditorProps) {
  const { onSaveBarHeight } = props;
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
  const [savedNote, setSavedNote] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const addReasonId = useId();
  const reasonId = useId();
  const barRef = useRef<HTMLDivElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(saved);
    setRowErrors({});
  }, [saved]);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useAdminUnsavedChanges(isDirty);
  const hasProblem = clash || !!error;

  // R9: after Add a link, move focus to the new row's Button name.
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`link-label-${focusId}`)?.focus();
    setFocusId(null);
  }, [focusId]);
  // B2: a save problem is shown in the Save bar; bring it into view and move focus to it.
  useEffect(() => {
    if (!hasProblem || !problemRef.current) return;
    problemRef.current.scrollIntoView?.({ block: 'nearest' });
    problemRef.current.focus();
  }, [hasProblem, error, clash]);
  // R4: the fixed Save bar (phone, only while there are unsaved changes) reports its height to the page,
  // which adds the same room after its last item (the Company default image box).
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!isDirty || !bar) { onSaveBarHeight?.(0); return; }
    const measure = () => onSaveBarHeight?.(Math.ceil(bar.getBoundingClientRect().height) || bar.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [isDirty, hasProblem, onSaveBarHeight]);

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
    { title: 'Scheduled or ended', rows: listed.filter((b) => b.status !== 'active') },
    { title: 'Hidden on this store', rows: buttons.filter((b) => b.hidden) },
  ];
  const previewItems: PreviewItem[] = shown.filter((b) => b.label.trim()).map((b) => ({ key: b.ref, label: b.label, icon: b.icon }));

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
  /**
   * B1: arrows swap a button with its neighbour among the buttons customers see now.
   * Returns the new draft, or null when the move would not change what customers see.
   */
  const movedDraft = (ref: string, delta: number): Draft | null => {
    const active = shown.map((b) => b.ref);
    const i = active.indexOf(ref);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= active.length) return null;
    [active[i], active[j]] = [active[j], active[i]];
    let k = 0;
    const nextListed = listed.map((b) => (b.status === 'active' ? active[k++] : b.ref));
    const hiddenRefs = buttons.filter((b) => b.hidden).map((b) => b.ref);
    const overrides = { ...draft.companyOverrides };
    if (ref.startsWith('company:')) {
      const key = ref.slice(8) as CompanyLinkKey;
      overrides[key] = { ...(overrides[key] ?? {}), moved: true };
    }
    const next: Draft = { ...draft, order: [...nextListed, ...hiddenRefs], companyOverrides: overrides };
    const after = shownButtons(buildButtons({
      reviewUrl, shopVisible, company, timeZone,
      links: next.links, order: next.order, overrides: next.companyOverrides, reviewFeatured: next.reviewFeatured,
    })).map((b) => b.ref);
    return after.join('|') === shown.map((b) => b.ref).join('|') ? null : next;
  };
  const moveState = (b: StoreButton, delta: number): { can: boolean; reason: string | null } => {
    if (movedDraft(b.ref, delta)) return { can: true, reason: null };
    const active = shown.map((x) => x.ref);
    const i = active.indexOf(b.ref);
    const neighbour = shown[i + delta];
    if (!neighbour) return { can: false, reason: delta < 0 ? 'Already first.' : 'Already last.' };
    if (delta < 0 && neighbour.featured && !b.featured) return { can: false, reason: FEATURED_UP_REASON };
    if (delta > 0 && b.featured && !neighbour.featured) return { can: false, reason: FEATURED_DOWN_REASON };
    return { can: false, reason: 'This button can\'t move that way.' };
  };
  const move = (ref: string, delta: number) => {
    const next = movedDraft(ref, delta);
    if (next) { setDraft(next); setSavedNote(false); }
  };
  const add = () => {
    if (atLimit) return;
    const id = `n${Date.now().toString(36)}`;
    setDraft((d) => ({ ...d, links: [...d.links, { id, label: '', url: 'https://', icon: 'standard', featured: false, startDate: null, endDate: null }] }));
    setEditing(`store:${id}`);
    setFocusId(id);
    setSavedNote(false);
  };

  const send = async (url: string, method: 'PUT' | 'POST', body: Record<string, unknown>, fallback: string) => {
    setSaving(true);
    setError(null);
    setClash(false);
    setSavedNote(false);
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
      setSavedNote(true);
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
    const count = Object.keys(errors).length;
    if (count) {
      setError(count === 1 ? '1 button needs a fix. It is marked in red above.' : `${count} buttons need a fix. They are marked in red above.`);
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
    const movable = !b.hidden && b.status === 'active';
    const up = movable ? moveState(b, -1) : { can: false, reason: null };
    const down = movable ? moveState(b, 1) : { can: false, reason: null };
    const canUp = up.can;
    const canDown = down.can;
    // A visible reason when Featured blocks the move; "Already first/last" is read to screen readers only.
    const upReasonId = `${reasonId}-${b.ref}-up`;
    const downReasonId = `${reasonId}-${b.ref}-down`;
    const open = editing === b.ref;
    const rowError = rowErrors[b.ref];
    const companyKey = b.kind === 'company' ? b.ref.slice(8) as CompanyLinkKey : null;
    const overridden = companyKey ? !!draft.companyOverrides[companyKey] : false;
    return (
      <li key={b.ref} className={`rounded-lg border p-2 sm:p-3 ${rowError ? 'border-red-500 border-2' : 'border-gray-200'}`} data-testid={`row-${b.ref}`} data-problem={rowError ? 'true' : undefined}>
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="sr-only">{LINK_ICON_LABELS[b.icon]}</span>
          <ButtonIcon icon={b.icon} />
          <span className="flex min-w-[5rem] flex-1 flex-col gap-1">
            <span className="min-w-0 max-w-full font-medium text-gray-900 break-words" data-testid={`name-${b.ref}`}>{b.label || 'New link'}</span>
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
              {movable && (
                <>
                  <button type="button" onClick={() => canUp && move(b.ref, -1)} aria-disabled={!canUp} aria-describedby={up.reason ? upReasonId : undefined} aria-label={`Move ${b.label || 'link'} up`} className={`${arrow} ${canUp ? arrowOn : arrowOff}`}>
                    <ArrowUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => canDown && move(b.ref, 1)} aria-disabled={!canDown} aria-describedby={down.reason ? downReasonId : undefined} aria-label={`Move ${b.label || 'link'} down`} className={`${arrow} ${canDown ? arrowOn : arrowOff}`}>
                    <ArrowDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                </>
              )}
              <button type="button" onClick={() => setEditing(open ? null : b.ref)} aria-expanded={open} aria-label={`${open ? 'Done' : 'Edit'} ${b.label || 'link'}`} className={`${arrow} px-3 border-gray-300`}>
                {open ? 'Done' : 'Edit'}
              </button>
            </>
          )}
        </div>
        {canEdit && up.reason && <p id={upReasonId} className={up.reason.startsWith('Featured') ? 'mt-1 text-sm text-gray-700' : 'sr-only'}>{up.reason}</p>}
        {canEdit && down.reason && down.reason !== up.reason && <p id={downReasonId} className={down.reason.startsWith('Featured') ? 'mt-1 text-sm text-gray-700' : 'sr-only'}>{down.reason}</p>}
        {canEdit && down.reason && down.reason === up.reason && <span id={downReasonId} className="sr-only">{down.reason}</span>}
        {canEdit && !movable && b.status !== 'active' && !b.hidden && <p className="mt-1 text-sm text-gray-600">{DATED_ROW_NOTE}</p>}
        {rowError && !open && <p className="mt-1 text-sm text-red-700" data-testid={`row-error-${b.ref}`}>{rowError}</p>}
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

  const problem = (
    <div role="alert" className="space-y-2">
      {clash && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-2">
          <p>{SAVE_CLASH_MESSAGE}</p>
          <button type="button" onClick={() => { setClash(false); void onSaved(); }} className="py-2 px-3 border border-amber-400 rounded-lg font-medium min-h-[44px]">Reload</button>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );

  return (
    <section className="space-y-4" aria-labelledby={`store-links-${locationId}`}>
      <div className="flex items-center justify-between gap-3">
        <h4 id={`store-links-${locationId}`} className="font-medium text-gray-900">Buttons on this store's page</h4>
        {canEdit && <p className="text-sm text-gray-600">{counted} of {MAX_LINKS_PER_STORE} buttons</p>}
      </div>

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

      {canEdit && savedNote && !isDirty && !hasProblem && (
        <p role="status" className="text-sm font-medium text-green-800" data-testid="saved-status">{SAVED_MESSAGE}</p>
      )}

      {canEdit && hasProblem && !isDirty && (
        <div ref={problemRef} tabIndex={-1} className="outline-none" data-testid="save-problem">{problem}</div>
      )}

      {canEdit && isDirty && (
        <>
          <div ref={barRef} className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white p-3 shadow-lg sm:static sm:z-auto sm:border-0 sm:p-0 sm:shadow-none" data-testid="save-bar">
            {hasProblem && <div ref={problemRef} tabIndex={-1} className="mb-2 outline-none" data-testid="save-problem">{problem}</div>}
            <p className="mb-2 text-xs text-gray-600">Live within 15 minutes after you save.</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={save} disabled={saving} className="flex-1 sm:flex-none py-2.5 px-4 bg-blue-600 text-white rounded-lg font-medium min-h-[44px] disabled:opacity-50">Save</button>
              <button type="button" onClick={() => { setDraft(saved); setRowErrors({}); setError(null); setClash(false); setEditing(null); }} className="flex-1 sm:flex-none py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">Cancel changes</button>
            </div>
          </div>
        </>
      )}

      {canEdit && canUndo && !isDirty && (
        <div className="space-y-2" data-testid="undo-inline">
          <p className="text-sm text-gray-700" data-testid="undo-sentence">{describeUndo(undoFields, 'store')}</p>
          <button type="button" onClick={() => void send(`/api/app/store-pages/${locationId}/links/undo`, 'POST', { expectedVersion: version }, 'Couldn\'t undo the change.')} disabled={saving} className="py-2.5 px-4 border border-gray-300 rounded-lg font-medium min-h-[44px]">
            Undo last change
          </button>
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
