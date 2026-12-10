// @vitest-environment jsdom
/** Stewards see All stores read-only (Theo, Dec 9, 2026, 1:17 PM PT). Admin view stays as built. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../src/App';
import { ADMIN_SECTIONS } from '../src/components/admin/adminSections';

const auth = vi.hoisted(() => ({
  role: 'Steward' as string,
  getIdToken: async () => 'test-token',
  signOut: async () => {},
  refreshAuthUser: async () => {},
  getStoreSessionHeader: () => null,
}));

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    authUser: { uid: 'test-uid', email: 'qa@test.invalid', role: auth.role, displayName: `Test ${auth.role}` },
    user: { uid: 'test-uid', email: 'qa@test.invalid' },
    authError: null,
    loading: false,
    isStoreSession: false,
    storeSession: null,
    signOut: auth.signOut,
    getIdToken: auth.getIdToken,
    getStoreSessionHeader: auth.getStoreSessionHeader,
    refreshAuthUser: auth.refreshAuthUser,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../src/components/DirectoryView', () => ({ DirectoryView: () => <div>Directory home (test stand-in)</div> }));

let width = 1280;
const mqListeners = new Set<() => void>();
function installMatchMedia() {
  window.matchMedia = ((query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0);
    return {
      get matches() { return width >= min; },
      media: query, onchange: null,
      addEventListener: (_: string, cb: () => void) => mqListeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => mqListeners.delete(cb),
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    };
  }) as unknown as typeof window.matchMedia;
}

const tile = (label: string, url: string | null, show: boolean) => ({ label, url, show });
const DEFAULTS = {
  version: 4, updatedAt: '2026-12-01T10:00:00.000Z', findStoreUrl: 'https://stores.example.test/find', defaultStoreImageUrl: null,
  linkGridMax: 6, customerService: { phone: '+1 555 010 0100', email: 'help@example.test' },
  defaultImage: { source: 'dynamic-qr', label: 'Company default image · Set by Shiekh' },
  tiles: {
    app: { label: 'Get the app', iosUrl: 'https://apps.example.test/ios', androidUrl: null, show: true },
    rewards: tile('Rewards', 'https://rewards.example.test', true), instagram: tile('Instagram', null, false),
    launch: tile('Launch calendar', 'https://launch.example.test', true), card: tile('Gift card', null, false), returns: tile('Returns', 'https://returns.example.test', true),
  },
};

const fetchLog: string[] = [];
function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}
function installFetch() {
  fetchLog.length = 0;
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchLog.push(`${init?.method || 'GET'} ${url}`);
    if (url === '/api/app/store-page-defaults-view') return json({ data: DEFAULTS });
    if (url.startsWith('/api/app/admin/store-page-defaults')) return json({ data: { ...DEFAULTS, canUndoSettings: true, undoFields: ['linkGridMax'], updatedBy: 'someone' } });
    return json({ data: [], users: [], clients: [] });
  }));
}
function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
const path = () => screen.getByTestId('location').textContent;
function renderApp(initialPath: string) {
  return render(<MemoryRouter initialEntries={[initialPath]}><AppRoutes /><LocationProbe /></MemoryRouter>);
}
const OTHER_IDS = ADMIN_SECTIONS.map((s) => s.id).filter((id) => id !== 'store-page-defaults');

beforeEach(() => { auth.role = 'Steward'; width = 1280; mqListeners.clear(); installMatchMedia(); installFetch(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Steward: All stores is read-only', () => {
  it('shows the view-only line and every value as plain text: no Save, Undo, inputs, dropdowns, checkboxes or dialogs', async () => {
    renderApp('/admin/store-page-defaults');
    await screen.findByTestId('store-defaults-readonly');
    expect(screen.getByText('View only. Only Admins can change these settings.')).toBeTruthy();
    // The page header has its own search box; look only inside the section.
    const panel = within(document.querySelector('[data-admin-section="store-page-defaults"]') as HTMLElement);
    // Any button left is part of the customer preview (Customer Service, More); none saves, undoes or edits.
    for (const b of panel.queryAllByRole('button')) expect(b.textContent?.trim()).toMatch(/^(Customer Service|More|Less)/);
    expect(panel.queryAllByRole('button', { name: /save|undo|cancel|yes/i })).toHaveLength(0);
    expect(document.querySelectorAll('[data-admin-section] input, [data-admin-section] select, [data-admin-section] textarea')).toHaveLength(0);
    expect(panel.queryAllByRole('checkbox')).toHaveLength(0);
    expect(panel.queryAllByRole('combobox')).toHaveLength(0);
    expect(panel.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Same content as the Admin screen.
    expect(screen.getByText('Link spots and Customer Service')).toBeTruthy();
    expect(screen.getByText('6 spots (2 rows)')).toBeTruthy();
    expect(screen.getByText('+1 555 010 0100')).toBeTruthy();
    expect(screen.getByText('help@example.test')).toBeTruthy();
    expect(screen.getByText('Buttons on every store page')).toBeTruthy();
    expect(screen.getByTestId('company-button-list')).toBeTruthy();
    expect(screen.getByText('https://rewards.example.test')).toBeTruthy();
    expect(screen.getByText('https://stores.example.test/find')).toBeTruthy();
    expect(screen.getAllByText('On').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Off').length).toBeGreaterThan(0);
    // Not the Admin hint about editing below.
    expect(document.body.textContent).not.toContain('use the six links below');
  });

  it('reads only the view route and sends no write', async () => {
    renderApp('/admin/store-page-defaults');
    await screen.findByTestId('store-defaults-readonly');
    expect(fetchLog).toEqual(['GET /api/app/store-page-defaults-view']);
  });

  it('sees just one section in the menu: Store landing page defaults', async () => {
    renderApp('/admin/store-page-defaults');
    await screen.findByTestId('store-defaults-readonly');
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-admin-nav="sidebar"] a[data-section-id]'));
    expect(links.map((a) => [a.dataset.sectionId, a.textContent])).toEqual([['store-page-defaults', 'Store landing page defaults']]);
    expect(screen.getAllByRole('button', { name: 'Admin' }).length).toBeGreaterThan(0);
  });

  it('/admin opens All stores on a wide screen, and on a phone lists only that one section', async () => {
    renderApp('/admin');
    await screen.findByTestId('store-defaults-readonly');
    expect(path()).toBe('/admin/store-page-defaults');
    cleanup();
    width = 390;
    renderApp('/admin');
    await waitFor(() => expect(document.querySelector('[data-admin-nav="list"]')).toBeTruthy());
    expect(path()).toBe('/admin');
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-admin-nav="list"] a[data-section-id]'));
    expect(links.map((a) => a.dataset.sectionId)).toEqual(['store-page-defaults']);
    expect(document.querySelectorAll('[data-admin-nav="list"] [role="group"]')).toHaveLength(1);
    await act(async () => { links[0].click(); });
    await screen.findByTestId('store-defaults-readonly');
  });

  it('cannot open any other Admin section, even by address; no admin calls are made', async () => {
    for (const id of OTHER_IDS) {
      fetchLog.length = 0;
      const { unmount } = renderApp(`/admin/${id}`);
      expect(await screen.findByText("You don't have access")).toBeTruthy();
      expect(path()).toBe(`/admin/${id}`);
      expect(document.querySelector('[data-admin-section]')).toBeNull();
      expect(document.querySelector('[data-admin-nav]')).toBeNull();
      expect(fetchLog).toEqual([]);
      unmount();
    }
  });
});

describe('Admin All stores is unchanged', () => {
  beforeEach(() => { auth.role = 'Admin'; });

  it('still shows the full menu, the editable form, Save and the admin route', async () => {
    renderApp('/admin/store-page-defaults');
    await screen.findByRole('heading', { name: 'Store landing page defaults', level: 2, hidden: true });
    await screen.findByRole('button', { name: 'Save company links' });
    expect(screen.queryByTestId('store-defaults-readonly')).toBeNull();
    expect(screen.queryByText('View only. Only Admins can change these settings.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save link spots and Customer Service' })).toBeTruthy();
    expect(document.querySelectorAll('input, select').length).toBeGreaterThan(5);
    expect(document.querySelectorAll('[data-admin-nav="sidebar"] a[data-section-id]')).toHaveLength(ADMIN_SECTIONS.length);
    expect(fetchLog).toContain('GET /api/app/admin/store-page-defaults');
    expect(fetchLog).not.toContain('GET /api/app/store-page-defaults-view');
  });
});
