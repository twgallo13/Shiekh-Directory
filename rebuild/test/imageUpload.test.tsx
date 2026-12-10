// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImageUpload } from '../src/components/ImageUpload';

describe('ImageUpload component', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders upload button when no image', () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    expect(screen.getByText('Test Image')).toBeTruthy();
    expect(screen.getByText('Upload')).toBeTruthy();
    expect(screen.queryByText('Replace')).toBeNull();
  });

  it('renders replace button when image exists', () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    expect(screen.getByText('Replace')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Test Image' })).toBeTruthy();
  });

  it('shows Use company default button when showUseDefault is true', () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    expect(screen.getByText('Use company default')).toBeTruthy();
  });

  it('shows confirm dialog when Use company default is clicked', async () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    fireEvent.click(screen.getByText('Use company default'));
    expect(await screen.findByRole('dialog', { name: 'Use company default' })).toBeTruthy();
    expect(screen.getByText('Use the company default instead of this store\'s custom image?')).toBeTruthy();
  });

  it('calls onUseDefault when confirm dialog is confirmed', async () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn().mockResolvedValue(undefined);
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    fireEvent.click(screen.getByText('Use company default'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('Yes, use default'));
    await waitFor(() => expect(onUseDefault).toHaveBeenCalled());
  });

  it('shows error message on upload failure', async () => {
    const onUpload = vi.fn().mockRejectedValue(new Error('Upload failed'));
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['test'], 'test.png', { type: 'image/png' });
    const input = document.getElementById('upload-test-image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Upload failed')).toBeTruthy();
  });

  it('rejects unsupported file types', async () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['<svg></svg>'], 'test.svg', { type: 'image/svg+xml' });
    const input = document.getElementById('upload-test-image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText("This isn't a supported image. Use a PNG, JPG or WebP.")).toBeTruthy();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects files exceeding size limit', async () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={1}
      />
    );

    const bigContent = new Array(2 * 1024 * 1024).fill('x').join('');
    const file = new File([bigContent], 'test.png', { type: 'image/png' });
    const input = document.getElementById('upload-test-image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('This file is too big. Choose one under 1 MB.')).toBeTruthy();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('disables buttons when disabled prop is true', () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        disabled
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    const replaceButton = screen.getByText('Replace').closest('label')!;
    expect(replaceButton.className).toContain('cursor-not-allowed');
    const useDefaultButton = screen.getByText('Use company default').closest('button')!;
    expect(useDefaultButton.disabled).toBe(true);
  });

  it('calls onUpload with selected file', async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['test'], 'test.png', { type: 'image/png' });
    const input = document.getElementById('upload-test-image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await waitFor(() => expect(onUpload).toHaveBeenCalledWith(file));
  });
});

const MOCK_TILES = {
  app: { label: 'Get the app', iosUrl: null, androidUrl: null, show: true },
  rewards: { label: 'Legacy rewards', url: null, show: false },
  instagram: { label: 'Instagram', url: null, show: false },
  launch: { label: 'Launch Calendar', url: null, show: false },
  card: { label: 'Sunbit card', url: null, show: false },
  returns: { label: 'Return policy', url: null, show: false },
};

describe('Image undo buttons', () => {
  beforeEach(async () => {
    vi.resetModules();
    const { setAuthGetter } = await import('../src/lib/api');
    setAuthGetter(async () => ({ isStoreSession: false, token: 'test-token' }));
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows company undo button when canUndoImage is true', async () => {
    const getIdToken = vi.fn().mockResolvedValue('test-token');
    const defaults = {
      version: 2,
      updatedAt: null,
      tiles: MOCK_TILES,
      findStoreUrl: null,
      defaultStoreImageUrl: null,
      linkGridMax: 9,
      customerService: { phone: '', email: 'support@shiekh.com' },
      canUndoSettings: false,
      canUndoImage: true,
      undoFields: ['brand.logoAssetId'],
      defaultImage: { source: 'dynamic-qr', label: 'Company default' },
      logoUrl: 'https://example.com/logo.png',
      defaultStoreImageAssetUrl: null,
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: defaults }),
    }));

    const { StorePageDefaultsTab } = await import('../src/components/StorePageDefaultsTab');
    render(<StorePageDefaultsTab getIdToken={getIdToken} />);

    expect(await screen.findByText('Undo last image change')).toBeTruthy();
  });

  it('hides company undo button when canUndoImage is false', async () => {
    const getIdToken = vi.fn().mockResolvedValue('test-token');
    const defaults = {
      version: 1,
      updatedAt: null,
      tiles: MOCK_TILES,
      findStoreUrl: null,
      defaultStoreImageUrl: null,
      linkGridMax: 9,
      customerService: { phone: '', email: 'support@shiekh.com' },
      canUndoSettings: false,
      canUndoImage: false,
      undoFields: [],
      defaultImage: { source: 'dynamic-qr', label: 'Company default' },
      logoUrl: null,
      defaultStoreImageAssetUrl: null,
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: defaults }),
    }));

    const { StorePageDefaultsTab } = await import('../src/components/StorePageDefaultsTab');
    render(<StorePageDefaultsTab getIdToken={getIdToken} />);

    await screen.findByText('Company logo');
    expect(screen.queryByText('Undo last image change')).toBeNull();
  });

  it('undo button is clickable and triggers action', async () => {
    const getIdToken = vi.fn().mockResolvedValue('test-token');
    const defaults = {
      version: 2,
      updatedAt: null,
      tiles: MOCK_TILES,
      findStoreUrl: null,
      defaultStoreImageUrl: null,
      linkGridMax: 9,
      customerService: { phone: '', email: 'support@shiekh.com' },
      canUndoSettings: false,
      canUndoImage: true,
      undoFields: ['brand.logoAssetId'],
      defaultImage: { source: 'dynamic-qr', label: 'Company default' },
      logoUrl: 'https://example.com/logo.png',
      defaultStoreImageAssetUrl: null,
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: defaults }),
    }));

    const { StorePageDefaultsTab } = await import('../src/components/StorePageDefaultsTab');
    render(<StorePageDefaultsTab getIdToken={getIdToken} />);

    const undoButton = await screen.findByText('Undo last image change');
    expect(undoButton).toBeTruthy();
    expect(undoButton.closest('button')).toBeTruthy();
    expect(undoButton.closest('button')!.disabled).toBe(false);
  });

  it('company defaults undo calls correct API with expectedVersion and reloads', async () => {
    const getIdToken = vi.fn().mockResolvedValue('test-token');
    let loadCount = 0;
    const undoRequests: Array<{ url: string; body: unknown }> = [];

    const makeDefaults = (version: number, canUndo: boolean) => ({
      version,
      updatedAt: null,
      tiles: MOCK_TILES,
      findStoreUrl: null,
      defaultStoreImageUrl: null,
      linkGridMax: 9,
      customerService: { phone: '', email: 'support@shiekh.com' },
      canUndoSettings: false,
      canUndoImage: canUndo,
      undoFields: canUndo ? ['brand.logoAssetId'] : [],
      defaultImage: { source: 'dynamic-qr', label: 'Company default' },
      logoUrl: canUndo ? 'https://example.com/logo.png' : null,
      defaultStoreImageAssetUrl: null,
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/app/store-page-assets/company/undo-last-image')) {
        const body = JSON.parse(options?.body as string || '{}');
        undoRequests.push({ url, body });
        return { ok: true, json: () => Promise.resolve({ data: { version: 1 } }) };
      }
      loadCount++;
      return {
        ok: true,
        json: () => Promise.resolve({ data: makeDefaults(loadCount === 1 ? 2 : 1, loadCount === 1) }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { StorePageDefaultsTab } = await import('../src/components/StorePageDefaultsTab');
    render(<StorePageDefaultsTab getIdToken={getIdToken} />);

    const undoButton = await screen.findByText('Undo last image change');
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(undoRequests.length).toBe(1);
    });

    const companyUndoPath = '/api/app/store-page-assets/company/undo-last-image';
    expect(undoRequests[0].url.endsWith(companyUndoPath)).toBe(true);
    expect(undoRequests[0].body).toEqual({ expectedVersion: 2 });

    await waitFor(() => {
      expect(loadCount).toBeGreaterThanOrEqual(2);
    });

    await waitFor(() => {
      expect(screen.queryByText('Undo last image change')).toBeNull();
    });
  });

  it('company defaults undo shows error on 409 conflict', async () => {
    const getIdToken = vi.fn().mockResolvedValue('test-token');
    const defaults = {
      version: 2,
      updatedAt: null,
      tiles: MOCK_TILES,
      findStoreUrl: null,
      defaultStoreImageUrl: null,
      linkGridMax: 9,
      customerService: { phone: '', email: 'support@shiekh.com' },
      canUndoSettings: false,
      canUndoImage: true,
      undoFields: ['brand.logoAssetId'],
      defaultImage: { source: 'dynamic-qr', label: 'Company default' },
      logoUrl: 'https://example.com/logo.png',
      defaultStoreImageAssetUrl: null,
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/app/store-page-assets/company/undo-last-image')) {
        return {
          ok: false,
          status: 409,
          json: () => Promise.resolve({
            error: { code: 'version_conflict', message: 'Someone else saved first. Reload and try again.' }
          }),
        };
      }
      return { ok: true, json: () => Promise.resolve({ data: defaults }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { StorePageDefaultsTab } = await import('../src/components/StorePageDefaultsTab');
    render(<StorePageDefaultsTab getIdToken={getIdToken} />);

    const undoButton = await screen.findByText('Undo last image change');
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(screen.getByText(/Someone else saved first/)).toBeTruthy();
    });
  });
});

describe('Store card undo photo tests', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    
    const { setAuthGetter } = await import('../src/lib/api');
    setAuthGetter(async () => ({ isStoreSession: false, token: 'test-token' }));
  });

  afterEach(() => {
    cleanup();
  });

  const MOCK_STORE_PAGE = {
    reviewUrl: null,
    websiteUrl: null,
    magentoStoreId: null,
    pageEnabled: true,
    version: 3,
    photoUrl: 'https://directory.shiekh.store/store-assets/abc123',
    photoAssetId: 'abc123',
    links: [],
    hoursSource: 'disabled',
    lastChange: {
      fields: ['photoAssetId'],
      newVersion: 3,
      at: new Date().toISOString(),
    },
    canUndoImage: true,
  };

  const MOCK_AUTH_USER = {
    uid: 'test-user',
    email: 'test@example.com',
    displayName: 'Test User',
    role: 'Admin' as const,
  };

  it('store card undo calls correct API with expectedVersion and reloads', async () => {
    const undoRequests: Array<{ url: string; body: unknown }> = [];
    let storePageLoadCount = 0;

    const makeStorePage = (version: number, canUndo: boolean) => ({
      ...MOCK_STORE_PAGE,
      version,
      canUndoImage: canUndo,
      lastChange: canUndo ? MOCK_STORE_PAGE.lastChange : null,
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      if (url.includes('/undo-last-image')) {
        const body = JSON.parse(options?.body as string || '{}');
        undoRequests.push({ url, body });
        return { ok: true, json: () => Promise.resolve({ data: { version: 2 } }) };
      }
      if (url.includes('/api/app/store-pages/loc-123')) {
        storePageLoadCount++;
        const isAfterUndo = storePageLoadCount > 1;
        return { ok: true, json: () => Promise.resolve({ data: makeStorePage(isAfterUndo ? 2 : 3, !isAfterUndo) }) };
      }
      if (url.includes('/api/app/admin/store-page-defaults')) {
        return { ok: true, json: () => Promise.resolve({ data: { tiles: MOCK_TILES, linkGridMax: 9 } }) };
      }
      return { ok: true, json: () => Promise.resolve({ data: {} }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { StorePageCard } = await import('../src/components/StorePageCard');
    render(
      <StorePageCard
        locationId="loc-123"
        storeNumber="S001"
        lifecycle="active"
        authUser={MOCK_AUTH_USER}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Undo last photo change')).toBeTruthy();
    });

    const undoButton = screen.getByText('Undo last photo change');
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(undoRequests.length).toBe(1);
    });

    const storeUndoPath = '/api/app/store-page-assets/stores/loc-123/undo-last-image';
    expect(undoRequests[0].url.endsWith(storeUndoPath)).toBe(true);
    expect(undoRequests[0].body).toEqual({ expectedVersion: 3 });

    await waitFor(() => {
      expect(storePageLoadCount).toBeGreaterThanOrEqual(2);
    });

    await waitFor(() => {
      expect(screen.queryByText('Undo last photo change')).toBeNull();
    });
  });

  it('store card undo shows error on 409 conflict', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/undo-last-image')) {
        return {
          ok: false,
          status: 409,
          json: () => Promise.resolve({
            error: { code: 'version_conflict', message: 'Someone else saved first.' }
          }),
        };
      }
      if (url.includes('/api/app/store-pages/loc-123')) {
        return { ok: true, json: () => Promise.resolve({ data: MOCK_STORE_PAGE }) };
      }
      if (url.includes('/api/app/admin/store-page-defaults')) {
        return { ok: true, json: () => Promise.resolve({ data: { tiles: MOCK_TILES, linkGridMax: 9 } }) };
      }
      return { ok: true, json: () => Promise.resolve({ data: {} }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { StorePageCard } = await import('../src/components/StorePageCard');
    render(
      <StorePageCard
        locationId="loc-123"
        storeNumber="S001"
        lifecycle="active"
        authUser={MOCK_AUTH_USER}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Undo last photo change')).toBeTruthy();
    });

    const undoButton = screen.getByText('Undo last photo change');
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(screen.getByText(/Someone else saved first/)).toBeTruthy();
    });
  });
});
