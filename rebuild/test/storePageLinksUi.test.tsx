// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LinkGridPreview } from '../src/components/LinkGridPreview';
import { DATED_ROW_NOTE, FEATURED_DOWN_REASON, FEATURED_UP_REASON, SAVED_MESSAGE, StoreLinksEditor } from '../src/components/StoreLinksEditor';
import { StorePageSettingsPanel } from '../src/components/StorePageSettingsPanel';
import type { StoreLink } from '../src/lib/storePageLinks';
import { StorePageDefaultsTab } from '../src/components/StorePageDefaultsTab';
import { buildCompanyButtonList, companyPreviewRows } from '../src/lib/companyButtonList';

const api = vi.hoisted(() => ({ apiFetch: vi.fn(), apiPost: vi.fn() }));
vi.mock('../src/lib/api', () => ({
  apiFetch: (...args: unknown[]) => api.apiFetch(...args),
  apiPost: (...args: unknown[]) => api.apiPost(...args),
  apiGet: vi.fn(),
  apiPatch: vi.fn(),
  setAuthGetter: () => {},
}));

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, label: `Link ${i + 1}` }));
const cs = { phone: '1-555-555-0100', email: 'support@example.test' };
const storeLink = (n: number, extra: Partial<StoreLink> = {}): StoreLink => ({
  id: `s${n}`, label: `Store link ${n}`, url: `https://events.example.test/${n}`, icon: 'standard', featured: false, startDate: null, endDate: null, ...extra,
});

function grid() {
  return within(screen.getByRole('list', { name: 'Link buttons' }));
}

describe('link grid preview', () => {
  afterEach(() => cleanup());

  it('9 or fewer links all show, no More, counter 7 of 9', () => {
    render(<LinkGridPreview items={items(7)} max={9} customerService={cs} />);
    expect(grid().getAllByRole('listitem')).toHaveLength(7);
    expect(screen.queryByRole('button', { name: /More/ })).toBeNull();
    expect(screen.getByText('7 of 9')).toBeTruthy();
  });

  it('10 links show the first 8 and More in the 9th spot; More opens the rest in place with Less at the end', () => {
    render(<LinkGridPreview items={items(10)} max={9} customerService={cs} />);
    const cells = grid().getAllByRole('listitem');
    expect(cells).toHaveLength(9);
    expect(cells[8].textContent).toContain('More');
    expect(screen.queryByText('Link 9')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    const open = grid().getAllByRole('listitem').map((c) => c.textContent?.trim());
    expect(open).toEqual([...items(10).map((i) => i.label), 'Less']);
    fireEvent.click(screen.getByRole('button', { name: /Less/ }));
    expect(screen.queryByText('Link 10')).toBeNull();
    expect(screen.getByText('9 of 9')).toBeTruthy();
  });

  it('an out-of-range max falls back to 9', () => {
    render(<LinkGridPreview items={items(11)} max={13} customerService={cs} />);
    expect(screen.getByText('9 of 9')).toBeTruthy();
  });

  it('Customer Service is a row below the grid, opens Call / Email / Cancel, and keeps focus inside', async () => {
    render(<LinkGridPreview items={items(3)} max={9} customerService={cs} />);
    const row = screen.getByRole('button', { name: /^Customer Service/ });
    expect(grid().queryByText('Customer Service')).toBeNull();
    row.focus();
    fireEvent.click(row);
    const dialog = await screen.findByRole('dialog');
    const call = within(dialog).getByRole('link', { name: /Call/ });
    expect(call.getAttribute('href')).toBe('tel:15555550100');
    expect(within(dialog).getByRole('link', { name: /Email/ }).getAttribute('href')).toBe('mailto:support@example.test');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.keyDown(document.activeElement || dialog, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('empty phone shows Email only', async () => {
    render(<LinkGridPreview items={items(1)} max={9} customerService={{ phone: '', email: 'support@example.test' }} />);
    fireEvent.click(screen.getByRole('button', { name: /^Customer Service/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('link', { name: /Call/ })).toBeNull();
    expect(within(dialog).getByRole('link', { name: /Email/ })).toBeTruthy();
  });
});

describe('store buttons editor', () => {
  beforeEach(() => {
    api.apiFetch.mockReset();
    api.apiPost.mockReset();
  });
  afterEach(() => cleanup());

  const company = [
    { key: 'rewards' as const, label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true },
    { key: 'instagram' as const, label: 'Instagram', url: 'https://www.instagram.com/shiekh', show: true },
  ];
  const base = {
    locationId: 'loc-1', version: 3, reviewUrl: 'https://g.page/r/x/review', shopVisible: true, company,
    order: [] as string[], companyOverrides: {}, reviewFeatured: true,
    linkGridMax: 9, customerService: cs, timeZone: 'America/Los_Angeles', canEdit: true, canUndo: false, onSaved: vi.fn(),
  };
  const cells = () => grid().getAllByRole('listitem').map((c) => c.textContent?.trim());

  it('preview = list: review (featured) first, shop second, company, store; ended event hidden; Under More group', () => {
    const links = [...Array.from({ length: 6 }, (_, i) => storeLink(i + 1)), storeLink(7, { featured: true }), storeLink(8, { endDate: '2020-01-01' })];
    render(<StoreLinksEditor {...base} links={links} />);
    const c = cells();
    expect(c[0]).toBe('Review us');
    expect(c[1]).toBe('Store link 7');
    expect(c[2]).toBe('Shop this store');
    expect(c).toHaveLength(9);
    expect(c[8]).toContain('More');
    expect(screen.getByText('Under More')).toBeTruthy();
    expect(screen.getByText('Scheduled or ended')).toBeTruthy();
    expect(screen.getByText('Ended')).toBeTruthy();
    expect(screen.queryByText('Store link 8', { selector: 'li span' })).toBeTruthy();
    expect(grid().queryByText('Store link 8')).toBeNull();
    expect(screen.getByText('9 of 9')).toBeTruthy();
  });

  it('review and shop move with the arrows; arrows at the ends are visibly disabled', () => {
    render(<StoreLinksEditor {...base} reviewFeatured={false} links={[]} />);
    const up = screen.getByRole('button', { name: 'Move Review us up' });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect(up.className).toContain('bg-gray-100');
    fireEvent.click(screen.getByRole('button', { name: 'Move Shop this store up' }));
    expect(cells().slice(0, 2)).toEqual(['Shop this store', 'Review us']);
  });

  it('hide a company link: Hidden on this store group, Use company default puts it back', () => {
    render(<StoreLinksEditor {...base} links={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Rewards' }));
    fireEvent.click(screen.getByLabelText('Hide on this store'));
    expect(screen.getByText('Hidden on this store', { selector: 'p' })).toBeTruthy();
    expect(grid().queryByText('Rewards')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use company default' }));
    expect(grid().getByText('Rewards')).toBeTruthy();
    expect(screen.queryByText('Hidden on this store')).toBeNull();
  });

  it('moving or changing a company link tags it Custom for this store, and the tag goes away with Use company default', () => {
    render(<StoreLinksEditor {...base} links={[]} />);
    expect(screen.queryByText('Custom for this store')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Move Instagram up' }));
    expect(screen.getByText('Custom for this store')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Instagram' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use company default' }));
    expect(screen.queryByText('Custom for this store')).toBeNull();
    expect(cells()).toEqual(['Review us', 'Shop this store', 'Rewards', 'Instagram']);
  });

  it('Add a link is disabled at 12 with the reason tied to it', () => {
    render(<StoreLinksEditor {...base} links={Array.from({ length: 8 }, (_, i) => storeLink(i + 1))} />);
    const add = screen.getByRole('button', { name: 'Add a link' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(add.getAttribute('aria-describedby') || '');
    expect(reason?.textContent).toBe('Remove a button to add another.');
  });

  it('empty store shows the plain empty message', () => {
    render(<StoreLinksEditor {...base} links={[]} />);
    expect(screen.getByText('No links added for this store. Use Add a link to add one.')).toBeTruthy();
  });

  it('blocks an http link before saving, then saves the whole layout with the version', async () => {
    api.apiFetch.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    render(<StoreLinksEditor {...base} links={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fireEvent.change(screen.getByLabelText('Button name'), { target: { value: 'Holiday event' } });
    fireEvent.change(screen.getByLabelText('Link (starts with https://)'), { target: { value: 'http://events.example.test/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Link must start with https://')).toBeTruthy();
    expect(api.apiFetch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Link (starts with https://)'), { target: { value: 'https://events.example.test/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.apiFetch).toHaveBeenCalledTimes(1));
    const [url, init] = api.apiFetch.mock.calls[0];
    expect(url).toBe('/api/app/store-pages/loc-1/links');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ expectedVersion: 3, reviewFeatured: true, companyOverrides: {}, order: [] });
    expect(body.links[0]).toMatchObject({ label: 'Holiday event', url: 'https://events.example.test/x', featured: false });
  });

  it('a save clash shows the plain message and a Reload button', async () => {
    api.apiFetch.mockResolvedValue(new Response(JSON.stringify({ error: { code: 'version_conflict', message: 'x' } }), { status: 409 }));
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 1 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else saved first. Reload to see their changes. Copy anything you typed before reloading.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('remove asks first', async () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1), storeLink(2)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Store link 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Remove “Store link 1”/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(grid().queryByText('Store link 1')).toBeNull());
  });

  it('warns before leaving with unsaved changes; the Save bar appears only then', () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    expect(screen.queryByTestId('save-bar')).toBeNull();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 1 up' }));
    expect(screen.getByTestId('save-bar').className).toContain('fixed');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('rows are one-line summaries; fields open inline with Edit', () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    expect(screen.queryByLabelText('Button name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Store link 1' }));
    expect(screen.getByLabelText('Button name')).toBeTruthy();
  });

  it('read-only roles see the list and preview without controls', () => {
    render(<StoreLinksEditor {...base} canEdit={false} links={[storeLink(1)]} />);
    expect(screen.queryByRole('button', { name: 'Add a link' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    expect(screen.getByTestId('link-grid-preview')).toBeTruthy();
  });

  it('Undo last change shows only when allowed and nothing is unsaved', async () => {
    api.apiPost.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    render(<StoreLinksEditor {...base} canUndo links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo last change' }));
    await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/app/store-pages/loc-1/links/undo', { expectedVersion: 3 }));
  });
});

describe('Marge round 1 fixes (store editor)', () => {
  beforeEach(() => {
    api.apiFetch.mockReset();
    api.apiPost.mockReset();
  });
  afterEach(() => cleanup());
  const company = [
    { key: 'rewards' as const, label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true },
  ];
  const base = {
    locationId: 'loc-1', version: 3, reviewUrl: 'https://g.page/r/x/review', shopVisible: true, company,
    order: [] as string[], companyOverrides: {}, reviewFeatured: false,
    linkGridMax: 9, customerService: cs, timeZone: 'America/Los_Angeles', canEdit: true, canUndo: false, onSaved: vi.fn(),
  };
  const cells = () => grid().getAllByRole('listitem').map((c) => c.textContent?.trim());

  it('B1: an arrow blocked by a Featured link is disabled with a visible reason tied by aria-describedby, and pressing it changes nothing', () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1, { label: 'Holiday sneaker event', featured: true })]} />);
    // Order now: Holiday (featured), Review us, Shop, Rewards.
    const up = screen.getByRole('button', { name: 'Move Review us up' });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(up.getAttribute('aria-describedby') || '');
    expect(reason?.textContent).toBe(FEATURED_UP_REASON);
    expect(reason?.className).not.toContain('sr-only');
    const before = cells();
    fireEvent.click(up);
    expect(cells()).toEqual(before);
    const down = screen.getByRole('button', { name: 'Move Holiday sneaker event down' });
    expect(down.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(down.getAttribute('aria-describedby') || '')?.textContent).toBe(FEATURED_DOWN_REASON);
    // Shop can still move up past Review (both not featured).
    fireEvent.click(screen.getByRole('button', { name: 'Move Shop this store up' }));
    expect(cells().slice(0, 3)).toEqual(['Holiday sneaker event', 'Shop this store', 'Review us']);
  });

  it('B1: every enabled arrow changes what customers see; dated and hidden rows have no arrows', () => {
    render(<StoreLinksEditor {...base} companyOverrides={{ rewards: { hidden: true } }} links={[storeLink(1), storeLink(2, { endDate: '2020-01-01' }), storeLink(3, { startDate: '2099-01-01' }), storeLink(4)]} />);
    expect(screen.queryByRole('button', { name: 'Move Store link 2 up' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move Store link 3 down' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Move Rewards/ })).toBeNull();
    expect(screen.getAllByText(DATED_ROW_NOTE)).toHaveLength(2);
    for (const btn of screen.getAllByRole('button', { name: /^Move / })) {
      if (btn.getAttribute('aria-disabled') === 'true') {
        expect(btn.getAttribute('aria-describedby'), btn.getAttribute('aria-label') || '').toBeTruthy();
        continue;
      }
      const before = cells().join('|');
      fireEvent.click(btn);
      expect(cells().join('|'), btn.getAttribute('aria-label') || '').not.toBe(before);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel changes' }));
    }
    // Store link 4 moves up past Store link 1 (the dated rows between them are skipped).
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 4 up' }));
    expect(cells()).toEqual(['Review us', 'Shop this store', 'Store link 4', 'Store link 1']);
  });

  it('B2: a save clash and server errors show inside the Save bar, with focus moved there', async () => {
    api.apiFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'version_conflict', message: 'x' } }), { status: 409 }));
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 1 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const bar = screen.getByTestId('save-bar');
    expect(await within(bar).findByText(/Someone else saved first/)).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Reload' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(bar).getByTestId('save-problem')));
    api.apiFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'stored_links_invalid', message: 'This store\'s saved links could not be read, so nothing was changed.' } }), { status: 409 }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(screen.getByTestId('save-bar')).findByText(/could not be read/)).toBeTruthy();
  });

  it('R10 + B2: every row with a problem is marked, the count is said, and the message is in the Save bar', async () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const bar = screen.getByTestId('save-bar');
    expect(await within(bar).findByText('2 buttons need a fix. They are marked in red above.')).toBeTruthy();
    expect(document.querySelectorAll('[data-problem="true"]')).toHaveLength(2);
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('R4: a spacer under the list matches the fixed Save bar; with nothing to save, Undo is inline (no fixed bar)', () => {
    const { unmount } = render(<StoreLinksEditor {...base} canUndo links={[storeLink(1)]} />);
    expect(screen.queryByTestId('save-bar')).toBeNull();
    expect(screen.getByTestId('undo-inline').className).not.toContain('fixed');
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 1 up' }));
    expect(screen.getByTestId('save-bar-spacer')).toBeTruthy();
    expect(screen.getByTestId('save-bar-spacer').className).toContain('sm:hidden');
    unmount();
  });

  it('R7: after Save and after Undo, "Saved. Live within 15 minutes." is announced with role=status', async () => {
    api.apiFetch.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    api.apiPost.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    const { rerender } = render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 1 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    // The parent reloads the saved data.
    rerender(<StoreLinksEditor {...base} canUndo order={['review', 'store:s1', 'shop', 'company:rewards']} links={[storeLink(1)]} />);
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe(SAVED_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Undo last change' }));
    await waitFor(() => expect(api.apiPost).toHaveBeenCalled());
    expect((await screen.findByRole('status')).textContent).toBe(SAVED_MESSAGE);
  });

  it('R8: the Edit/Done button name matches its visible word', () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Store link 1' }));
    const done = screen.getByRole('button', { name: 'Done Store link 1' });
    expect(done.textContent).toBe('Done');
    expect(screen.queryByRole('button', { name: 'Edit Store link 1' })).toBeNull();
  });

  it('R9: Add a link moves focus to the new row Button name', async () => {
    render(<StoreLinksEditor {...base} links={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Button name')));
  });

  it('R1 + O1: preview tiles draw the chosen icon, show no Featured star, and skip unnamed links', () => {
    render(<StoreLinksEditor {...base} reviewFeatured links={[storeLink(1, { icon: 'gift', featured: true })]} />);
    const preview = screen.getByTestId('link-grid-preview');
    expect(within(preview).queryByText(/Featured|★/)).toBeNull();
    expect(preview.querySelector('[data-testid="preview-icon-gift"]')).toBeTruthy();
    expect(preview.querySelector('[data-testid="preview-icon-star"]')).toBeTruthy();
    expect(preview.querySelector('[data-testid="preview-icon-bag"]')).toBeTruthy();
    const before = cells().length;
    fireEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    expect(cells().length).toBe(before);
  });
});

describe('Marge round 1 fixes (All stores)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const tiles = {
    app: { label: 'Get the app', iosUrl: null, androidUrl: null, show: false },
    rewards: { label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true },
    instagram: { label: 'Instagram', url: 'https://www.instagram.com/example', show: true },
    launch: { label: 'Launch calendar', url: 'https://www.shiekh.com/launch', show: true },
    card: { label: 'Shiekh card', url: 'https://www.shiekh.com/card', show: true },
    returns: { label: 'Returns', url: 'https://www.shiekh.com/returns', show: true },
  };
  const payload = { data: {
    version: 3, updatedAt: null, tiles, findStoreUrl: null, defaultStoreImageUrl: null, linkGridMax: 9,
    customerService: cs, canUndoSettings: false, defaultImage: { source: 'dynamic-qr', label: 'Company default image · Set by Shiekh' },
  } };

  it('R5: the preview follows the Visible link spots dropdown before Save, with "This changes every store page."', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })));
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    await screen.findByTestId('company-button-list');
    expect(screen.getByTestId('link-grid-max-effect').textContent).toContain('This changes every store page.');
    expect(screen.getByText('7 of 9')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Visible link spots'), { target: { value: '6' } });
    expect(screen.getByText('6 of 6')).toBeTruthy();
    expect(screen.getByRole('button', { name: /More/ })).toBeTruthy();
    expect(screen.getByTestId('link-grid-max-effect').textContent).toContain('Stores with more than 6 links will show a More button.');
  });

  it('R6: each Save button says what it saves', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })));
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    await screen.findByTestId('company-button-list');
    const a = screen.getByRole('button', { name: 'Save link spots and Customer Service' });
    const b = screen.getByRole('button', { name: 'Save company links' });
    expect(document.getElementById(a.getAttribute('aria-describedby') || '')?.textContent).toMatch(/Saves only this box/);
    expect(document.getElementById(b.getAttribute('aria-describedby') || '')?.textContent).toMatch(/Saves the six company links/);
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
  });

  it('R7: the settings box says "Saved. Live within 15 minutes." after Save', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 })));
    const onSaved = vi.fn();
    const { rerender } = render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={cs} canUndo={false} getIdToken={async () => 't'} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Visible link spots'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save link spots and Customer Service' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    // The parent reloads with the saved value.
    rerender(<StorePageSettingsPanel version={5} linkGridMax={6} customerService={cs} canUndo getIdToken={async () => 't'} onSaved={onSaved} />);
    expect((await screen.findByRole('status')).textContent).toBe('Saved. Live within 15 minutes.');
  });

  it('R11: a load error on All stores offers Try again', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    const again = await screen.findByRole('button', { name: 'Try again' });
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(payload), { status: 200 }));
    fireEvent.click(again);
    expect(await screen.findByTestId('company-button-list')).toBeTruthy();
  });
});

describe('All stores settings panel', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('offers only 3, 6, 9 and 12 and sends only what changed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={{ phone: '1-888-574-4354', email: 'support@shiekh.com' }} canUndo={false} getIdToken={async () => 't'} onSaved={vi.fn()} />);
    const select = screen.getByLabelText(/Visible link spots/) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['3', '6', '9', '12']);
    fireEvent.change(select, { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save link spots and Customer Service' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/app/admin/store-page-settings');
    expect(JSON.parse(init.body)).toEqual({ expectedVersion: 4, linkGridMax: 6 });
  });

  it('refuses a bad phone before sending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={{ phone: '', email: 'support@shiekh.com' }} canUndo={false} getIdToken={async () => 't'} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Customer Service phone/), { target: { value: 'call us' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save link spots and Customer Service' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('change history labels for store buttons', () => {
  it('shows JSON changes in plain words', async () => {
    const { formatStorePageJson } = await import('../src/components/AuditHistory');
    expect(formatStorePageJson('[{"id":"a","label":"Holiday event"},{"id":"b","label":"Shop"}]')).toBe('Holiday event, Shop');
    expect(formatStorePageJson('["review","company:rewards","store:a1"]')).toBe('review, rewards, store link a1');
    expect(formatStorePageJson('{"rewards":{"hidden":true},"instagram":{"label":"Ours","moved":true}}')).toBe('rewards: hidden; instagram: moved, named "Ours"');
    expect(formatStorePageJson('{"phone":"","email":"support@example.test"}')).toBe('Phone (none) · Email support@example.test');
    expect(formatStorePageJson('[]')).toBe('(none)');
    expect(formatStorePageJson('https://example.test')).toBeNull();
  });
});

describe('phone row summary: icon, name, tags', () => {
  afterEach(() => cleanup());
  const truncating = (el: HTMLElement | null): boolean => {
    let node: HTMLElement | null = el;
    while (node) {
      const cls = typeof node.className === 'string' ? node.className : '';
      const style = node.getAttribute('style') || '';
      if (/(^|\s)truncate(\s|$)|text-ellipsis|overflow-hidden|line-clamp/.test(cls) || /text-overflow/.test(style)) return true;
      node = node.parentElement;
    }
    return false;
  };

  it('tags and names are never inside a truncating element (names wrap, Marge R3)', () => {
    render(<StoreLinksEditor
      locationId="loc-1" version={3} reviewUrl="https://g.page/r/x/review" shopVisible
      company={[{ key: 'rewards', label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true }]}
      links={[storeLink(1, { label: 'Holiday sneaker event', featured: true, endDate: '2020-01-01' })]}
      order={[]} companyOverrides={{ rewards: { hidden: true } }} reviewFeatured
      linkGridMax={9} customerService={cs} timeZone="America/Los_Angeles" canEdit canUndo={false} onSaved={vi.fn()}
    />);
    const rows = ['row-review', 'row-store:s1', 'row-company:rewards'].map((id) => screen.getByTestId(id));
    const found: string[] = [];
    for (const row of rows) {
      for (const text of ['Featured', 'Hidden on this store', 'Ended']) {
        for (const el of within(row).queryAllByText(text, { exact: true })) {
          found.push(text);
          expect(truncating(el as HTMLElement), text).toBe(false);
        }
      }
    }
    expect(found).toContain('Featured');
    expect(found).toContain('Hidden on this store');
    expect(found).toContain('Ended');
    const name = screen.getByText('Holiday sneaker event');
    expect(truncating(name as HTMLElement)).toBe(false);
    expect(name.className).toContain('break-words');
    expect(name.children.length).toBe(0);
    expect(screen.getByTestId('row-store:s1').querySelector('[data-testid="icon-standard"]')).toBeTruthy();
    expect(screen.getByTestId('row-review').querySelector('[data-testid="icon-star"]')).toBeTruthy();
  });

  it('tags can wrap (never nowrap or shrink-0) so a long tag stays readable at 390 px', () => {
    render(<StoreLinksEditor
      locationId="loc-1" version={3} reviewUrl="https://g.page/r/x/review" shopVisible
      company={[{ key: 'rewards', label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true }, { key: 'instagram', label: 'Instagram', url: 'https://www.instagram.com/x', show: true }]}
      links={[storeLink(1, { label: 'Raffle', startDate: '2099-01-01' })]}
      order={[]} companyOverrides={{ rewards: { label: 'Ours' }, instagram: { hidden: true } }} reviewFeatured
      linkGridMax={9} customerService={cs} timeZone="America/Los_Angeles" canEdit canUndo={false} onSaved={vi.fn()}
    />);
    const lines = Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tags-"]'));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    const tagEls = lines.flatMap((line) => Array.from(line.children) as HTMLElement[]);
    const texts = tagEls.map((t) => t.textContent);
    for (const want of ['Custom for this store', 'Hidden on this store', 'Featured']) expect(texts.some((t) => t?.includes(want)), want).toBe(true);
    expect(texts.some((t) => t?.startsWith('Starts '))).toBe(true);
    for (const el of tagEls) {
      expect(el.className, el.textContent || '').not.toMatch(/whitespace-nowrap|shrink-0|truncate/);
      expect(el.className).toContain('max-w-full');
      // The tag line sits below the name, in its own wrapping container.
      const line = el.closest('[data-testid^="tags-"]') as HTMLElement;
      expect(line.className).toContain('flex-wrap');
      expect(line.previousElementSibling?.getAttribute('data-testid')).toMatch(/^name-/);
    }
  });
});

describe('undo sentence (plan §4.6)', () => {
  afterEach(() => cleanup());
  const storeProps = {
    locationId: 'loc-1', version: 3, reviewUrl: null, shopVisible: false, company: [], links: [storeLink(1)], order: [] as string[],
    companyOverrides: {}, reviewFeatured: true, linkGridMax: 9, customerService: cs, timeZone: 'America/Los_Angeles', canEdit: true, onSaved: vi.fn(),
  };

  it('store editor says what undo puts back, from the last change', () => {
    render(<StoreLinksEditor {...storeProps} canUndo undoFields={['links', 'order']} />);
    expect(screen.getByTestId('undo-sentence').textContent).toBe('Undo will put back the store links and the button order as they were before your last save.');
    expect(screen.getByRole('button', { name: 'Undo last change' })).toBeTruthy();
  });

  it('store editor falls back to a plain general sentence when the fields are unknown', () => {
    render(<StoreLinksEditor {...storeProps} canUndo />);
    expect(screen.getByTestId('undo-sentence').textContent).toBe('Undo will put back the buttons as they were before your last save.');
  });

  it('no sentence and no button when undo is not allowed', () => {
    render(<StoreLinksEditor {...storeProps} canUndo={false} undoFields={['links']} />);
    expect(screen.queryByTestId('undo-sentence')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo last change' })).toBeNull();
  });

  it('All stores panel says what undo puts back', () => {
    render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={cs} canUndo undoFields={['linkGridMax']} getIdToken={async () => 't'} onSaved={vi.fn()} />);
    expect(screen.getByTestId('undo-sentence').textContent).toBe('Undo will put back the visible link spots as they were before your last save.');
    cleanup();
    render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={cs} canUndo undoFields={['linkGridMax', 'customerService']} getIdToken={async () => 't'} onSaved={vi.fn()} />);
    expect(screen.getByTestId('undo-sentence').textContent).toBe('Undo will put back the visible link spots and the Customer Service phone and email as they were before your last save.');
    cleanup();
    render(<StorePageSettingsPanel version={4} linkGridMax={9} customerService={cs} canUndo getIdToken={async () => 't'} onSaved={vi.fn()} />);
    expect(screen.getByTestId('undo-sentence').textContent).toBe('Undo will put back these settings as they were before your last save.');
  });
});

describe('All stores: read-only company button list (plan §4.4 line 102, smaller option)', () => {
  afterEach(() => cleanup());
  const tiles = {
    app: { label: 'Get the app', iosUrl: null, androidUrl: null, show: false },
    rewards: { label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true },
    instagram: { label: 'Instagram', url: 'https://www.instagram.com/example', show: false },
    launch: { label: 'Launch calendar', url: null, show: true },
    card: { label: 'Shiekh card', url: 'https://www.shiekh.com/card', show: true },
    returns: { label: 'Returns', url: null, show: false },
  } as const;

  const stubDefaults = (t: unknown = tiles) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: {
        version: 3, updatedAt: null, tiles: t, findStoreUrl: null, defaultStoreImageUrl: null, linkGridMax: 9,
        customerService: { phone: '1-555-555-0100', email: 'support@example.test' }, canUndoSettings: false,
        defaultImage: { source: 'dynamic-qr', label: 'Company default image · Set by Shiekh' },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
  };

  it('builds the review placeholder, shop, then the six tiles in the fixed COMPANY_TILE_ORDER', () => {
    const rows = buildCompanyButtonList(structuredClone(tiles) as never);
    expect(rows.map((r) => r.key)).toEqual(['review', 'shop', 'app', 'rewards', 'instagram', 'launch', 'card', 'returns']);
    expect(rows[0].label).toBe('Store review link (set on each store)');
    expect(rows[1].label).toBe('Shop this store');
    expect(rows[0].locked && rows[1].locked).toBe(true);
  });

  it('marks a company link On only when it is shown and has a saved link', () => {
    const rows = buildCompanyButtonList(structuredClone(tiles) as never);
    const state = Object.fromEntries(rows.map((r) => [r.key, r.state]));
    expect(state).toMatchObject({ rewards: 'on', card: 'on', instagram: 'off', app: 'off', returns: 'off', launch: 'off' });
    const note = Object.fromEntries(rows.map((r) => [r.key, r.note]));
    expect(note.launch).toBe('No link saved yet');
    expect(note.instagram).toBe('Turned off');
    expect(note.app).toBe('Turned off, and no link saved yet');
  });

  it('the app tile is On when it has only a Google Play link', () => {
    const t = structuredClone(tiles) as Record<string, Record<string, unknown>>;
    t.app = { label: 'Get the app', iosUrl: null, androidUrl: 'https://play.google.com/store/apps/example', show: true };
    const rows = buildCompanyButtonList(t as never);
    expect(rows.find((r) => r.key === 'app')?.state).toBe('on');
  });

  it('the preview is drawn from the same list and leaves out the off company links', () => {
    const rows = buildCompanyButtonList(structuredClone(tiles) as never);
    expect(companyPreviewRows(rows).map((r) => r.key)).toEqual(['review', 'shop', 'rewards', 'card']);
  });

  it('renders the list and matching preview on All stores, with no reorder or Featured controls', async () => {
    stubDefaults();
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    const list = await screen.findByTestId('company-button-list');
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'company-row-review', 'company-row-shop', 'company-row-app', 'company-row-rewards',
      'company-row-instagram', 'company-row-launch', 'company-row-card', 'company-row-returns',
    ]);
    expect(within(list).getByText('Store review link (set on each store)')).toBeTruthy();
    expect(within(list).getAllByText('Locked').length).toBe(1);
    expect(within(list).getAllByText('On').length).toBe(2);
    expect(within(list).getAllByText('Off').length).toBe(4);
    // Read-only: no arrow buttons, no Edit, no Featured tag in this list.
    expect(within(list).queryAllByRole('button').length).toBe(0);
    expect(within(list).queryByText(/Featured/)).toBeNull();
    const preview = screen.getAllByTestId('link-grid-preview')[0];
    const cells = within(preview).getByRole('list', { name: 'Link buttons' });
    expect(within(cells).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Review us', 'Shop this store', 'Rewards', 'Shiekh card',
    ]);
  });

  it('preview shows the customer label "Review us" in the review cell; the list row keeps the placeholder text and Locked tag (Marge item 3)', async () => {
    stubDefaults();
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    const list = await screen.findByTestId('company-button-list');
    const reviewRow = within(list).getByTestId('company-row-review');
    expect(reviewRow.textContent).toContain('Store review link (set on each store)');
    expect(within(reviewRow).getByText('Locked')).toBeTruthy();
    const preview = screen.getAllByTestId('link-grid-preview')[0];
    const cells = within(preview).getByRole('list', { name: 'Link buttons' });
    const first = within(cells).getAllByRole('listitem')[0];
    expect(first.textContent).toBe('Review us');
    expect(within(preview).queryByText(/set on each store/)).toBeNull();
  });

  it('follows unsaved edits in the company link boxes below', async () => {
    stubDefaults();
    render(<StorePageDefaultsTab getIdToken={async () => 'token'} />);
    const list = await screen.findByTestId('company-button-list');
    fireEvent.click(screen.getAllByLabelText('Show Return policy')[0]);
    expect(within(list).getByTestId('company-row-returns').textContent).toContain('No link saved yet');
    fireEvent.change(document.getElementById('tile-rewards-label') as HTMLInputElement, { target: { value: 'Rewards club' } });
    expect(within(list).getByTestId('company-row-rewards').textContent).toContain('Rewards club');
  });
});
