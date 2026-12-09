// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LinkGridPreview } from '../src/components/LinkGridPreview';
import { StoreLinksEditor } from '../src/components/StoreLinksEditor';
import { StorePageSettingsPanel } from '../src/components/StorePageSettingsPanel';
import type { StoreLink } from '../src/lib/storePageLinks';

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
    const row = screen.getByRole('button', { name: 'Customer Service' });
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
    fireEvent.click(screen.getByRole('button', { name: 'Customer Service' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('link', { name: /Call/ })).toBeNull();
    expect(within(dialog).getByRole('link', { name: /Email/ })).toBeTruthy();
  });
});

describe('store links editor', () => {
  beforeEach(() => {
    api.apiFetch.mockReset();
    api.apiPost.mockReset();
  });
  afterEach(() => cleanup());

  const base = {
    locationId: 'loc-1', version: 3, fixedItems: [{ key: 'review', label: 'Review us' }, { key: 'shop', label: 'Shop this store' }],
    linkGridMax: 9, maxLinks: 12, customerService: cs, timeZone: 'America/Los_Angeles', canEdit: true, canUndo: false, onSaved: vi.fn(),
  };

  it('preview matches the list: featured first, ended event hidden, Under More labels', () => {
    const links = [
      ...Array.from({ length: 7 }, (_, i) => storeLink(i + 1)),
      storeLink(8, { featured: true }),
      storeLink(9, { endDate: '2020-01-01' }),
    ];
    render(<StoreLinksEditor {...base} links={links} />);
    const cells = grid().getAllByRole('listitem').map((c) => c.textContent);
    expect(cells.slice(0, 3)).toEqual(['Review us', 'Shop this store', 'Store link 8']);
    expect(cells).toHaveLength(9);
    expect(cells[8]).toContain('More');
    expect(screen.queryByText('Store link 9', { selector: 'li' })).toBeNull();
    expect(screen.getAllByText(/Ended/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Under More/).length).toBe(2);
  });

  it('disables Add link at 12 buttons and says how to add another', () => {
    render(<StoreLinksEditor {...base} links={Array.from({ length: 10 }, (_, i) => storeLink(i + 1))} />);
    expect((screen.getByRole('button', { name: 'Add link' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Remove a button to add another.')).toBeTruthy();
  });

  it('blocks an http link before saving, then saves https with the version', async () => {
    api.apiFetch.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    render(<StoreLinksEditor {...base} links={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    fireEvent.change(screen.getByLabelText('Button name'), { target: { value: 'Holiday event' } });
    fireEvent.change(screen.getByLabelText('Link (starts with https://)'), { target: { value: 'http://events.example.test/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save links' }));
    expect(await screen.findByText('Link must start with https://')).toBeTruthy();
    expect(api.apiFetch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Link (starts with https://)'), { target: { value: 'https://events.example.test/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save links' }));
    await waitFor(() => expect(api.apiFetch).toHaveBeenCalledTimes(1));
    const [url, init] = api.apiFetch.mock.calls[0];
    expect(url).toBe('/api/app/store-pages/loc-1/links');
    const body = JSON.parse(init.body);
    expect(body.expectedVersion).toBe(3);
    expect(body.links[0]).toMatchObject({ label: 'Holiday event', url: 'https://events.example.test/x', featured: false });
  });

  it('remove asks first; arrows change the order', async () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1), storeLink(2)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Store link 2 up' }));
    expect(grid().getAllByRole('listitem').map((c) => c.textContent).slice(2)).toEqual(['Store link 2', 'Store link 1']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Store link 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Remove “Store link 1”/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Store link 1', { selector: 'li' })).toBeNull());
  });

  it('warns before leaving with unsaved changes', () => {
    render(<StoreLinksEditor {...base} links={[storeLink(1)]} />);
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByLabelText('Button name'), { target: { value: 'Changed' } });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('read-only roles see only the preview', () => {
    render(<StoreLinksEditor {...base} canEdit={false} links={[storeLink(1)]} />);
    expect(screen.queryByRole('button', { name: 'Add link' })).toBeNull();
    expect(screen.queryByLabelText('Button name')).toBeNull();
    expect(screen.getByTestId('link-grid-preview')).toBeTruthy();
  });

  it('shows Undo last change only when allowed and nothing is unsaved', async () => {
    api.apiPost.mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    render(<StoreLinksEditor {...base} canUndo links={[storeLink(1)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo last change' }));
    await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith('/api/app/store-pages/loc-1/links/undo', { expectedVersion: 3 }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
