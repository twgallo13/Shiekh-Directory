// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PrintableDirectoryView } from '../src/components/PrintableDirectoryView';
import {
  PRINT_COLUMNS,
  STORAGE_KEY,
  getDefaultColumnSelection,
  loadColumnSelection,
  saveColumnSelection,
  getVisibleColumns,
  isSMCellPhoneVisible,
} from '../src/lib/printColumns';
import { formatPhoneDisplay, phoneLast4 } from '../src/lib/phoneFormat';

const authMock = vi.hoisted(() => ({
  authUser: { uid: 'test-uid', email: 'admin@test.com', role: 'Admin', displayName: 'Test Admin' },
  getIdToken: vi.fn(async () => 'test-token'),
}));

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => authMock,
}));

vi.mock('../src/hooks/useDocumentTitle', () => ({
  useDocumentTitle: () => {},
}));

function createExportData(options: {
  canViewMobilePhones?: boolean;
  storeCount?: number;
  includeVacantSM?: boolean;
  includeVacantASM?: boolean;
} = {}) {
  const { canViewMobilePhones = true, storeCount = 3, includeVacantSM = false, includeVacantASM = false } = options;
  
  const stores = Array.from({ length: storeCount }, (_, i) => ({
    id: `store-${i + 1}`,
    storeNumber: `${48 + i}`,
    name: `Test Store ${i + 1}`,
    kind: 'store',
    address: `${100 + i} Main Street`,
    suite: i === 0 ? 'Suite 100' : i === 1 ? '200' : '',
    city: 'Los Angeles',
    state: 'CA',
    zip: `9000${i}`,
    phone: `+121355501${String(i).padStart(2, '0')}`,
    phoneFormatted: `(213) 555-01${String(i).padStart(2, '0')}`,
    sharedInboxEmail: `store${48 + i}@shiekh.com`,
    regionId: 'region-1',
    regionName: 'West',
    districtId: 'district-1',
    districtName: 'District 1',
    storeManager: includeVacantSM && i === 0 ? '' : `Manager ${i + 1}`,
    storeManagerStatus: includeVacantSM && i === 0 ? 'vacant' : 'filled',
    storeManagerPhone: `+121355502${String(i).padStart(2, '0')}`,
    storeManagerMobile: `+121355503${String(i).padStart(2, '0')}`,
    districtManager: 'DM Smith',
    districtManagerStatus: 'filled',
    assistantStoreManagers: includeVacantASM && i === 0 ? [] : [`ASM ${i + 1}A`, `ASM ${i + 1}B`],
    asmStatus: includeVacantASM && i === 0 ? 'vacant' : 'filled',
    keyHolders: [`KH ${i + 1}`],
    khStatus: 'filled',
    lifecycle: 'active',
  }));

  return {
    generatedAt: new Date().toISOString(),
    locationCount: storeCount,
    canViewMobilePhones,
    districts: [{
      id: 'district-1',
      name: 'District 1',
      districtManager: 'DM Smith',
      stores,
    }],
  };
}

function mockFetchSuccess(exportData = createExportData()) {
  global.fetch = vi.fn(async (url: string) => {
    if (url.includes('/prepare')) {
      return { ok: true, json: async () => ({ token: 'test-token-123' }) } as Response;
    }
    if (url.includes('/pdf-data')) {
      return { ok: true, json: async () => exportData } as Response;
    }
    return { ok: false, status: 404 } as Response;
  }) as typeof fetch;
}

function renderView() {
  return render(
    <MemoryRouter>
      <PrintableDirectoryView />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  authMock.authUser.role = 'Admin';
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ============================================================
// Phone Formatting Tests
// ============================================================

describe('formatPhoneDisplay', () => {
  it('formats 10-digit US numbers as (XXX) XXX-XXXX', () => {
    expect(formatPhoneDisplay('2135550999')).toBe('(213) 555-0999');
    expect(formatPhoneDisplay('3105551234')).toBe('(310) 555-1234');
  });

  it('formats 11-digit US numbers with leading 1 as (XXX) XXX-XXXX', () => {
    expect(formatPhoneDisplay('12135550999')).toBe('(213) 555-0999');
    expect(formatPhoneDisplay('+12135550999')).toBe('(213) 555-0999');
  });

  it('strips non-digits before formatting', () => {
    expect(formatPhoneDisplay('+1 (213) 555-0999')).toBe('(213) 555-0999');
    expect(formatPhoneDisplay('213-555-0999')).toBe('(213) 555-0999');
    expect(formatPhoneDisplay('213.555.0999')).toBe('(213) 555-0999');
  });

  it('returns trimmed raw value for non-standard numbers', () => {
    expect(formatPhoneDisplay('+44 20 7946 0958')).toBe('+44 20 7946 0958');
    expect(formatPhoneDisplay('12345')).toBe('12345');
    expect(formatPhoneDisplay('  international  ')).toBe('international');
  });

  it('returns em dash for empty/null/undefined', () => {
    expect(formatPhoneDisplay('')).toBe('—');
    expect(formatPhoneDisplay(null)).toBe('—');
    expect(formatPhoneDisplay(undefined)).toBe('—');
    expect(formatPhoneDisplay('   ')).toBe('—');
  });
});

describe('phoneLast4', () => {
  it('extracts last 4 digits', () => {
    expect(phoneLast4('+12135550999')).toBe('0999');
    expect(phoneLast4('(213) 555-1234')).toBe('1234');
  });

  it('returns empty string for null/undefined/empty', () => {
    expect(phoneLast4('')).toBe('');
    expect(phoneLast4(null)).toBe('');
    expect(phoneLast4(undefined)).toBe('');
  });
});

// ============================================================
// Column Configuration Tests
// ============================================================

describe('getDefaultColumnSelection', () => {
  it('enables default columns when canViewMobilePhones is true', () => {
    const selection = getDefaultColumnSelection(true);
    
    // Locked columns always on
    expect(selection.storeNumber).toBe(true);
    expect(selection.name).toBe(true);
    
    // Default on columns
    expect(selection.address).toBe(true);
    expect(selection.city).toBe(true);
    expect(selection.state).toBe(true);
    expect(selection.phone).toBe(true);
    expect(selection.storeManager).toBe(true);
    expect(selection.smCellPhone).toBe(true);
    
    // Default off columns
    expect(selection.smWorkPhone).toBe(false);
    expect(selection.zip).toBe(false);
    expect(selection.storeEmail).toBe(false);
    expect(selection.assistantManagers).toBe(false);
    expect(selection.keyHolders).toBe(false);
  });

  it('disables smCellPhone when canViewMobilePhones is false', () => {
    const selection = getDefaultColumnSelection(false);
    expect(selection.smCellPhone).toBe(false);
  });
});

describe('loadColumnSelection', () => {
  it('returns defaults when localStorage is empty', () => {
    const selection = loadColumnSelection(true);
    expect(selection).toEqual(getDefaultColumnSelection(true));
  });

  it('loads saved preferences from localStorage', () => {
    const saved = { address: false, smWorkPhone: true };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    
    const selection = loadColumnSelection(true);
    expect(selection.address).toBe(false);
    expect(selection.smWorkPhone).toBe(true);
  });

  it('ignores invalid JSON and returns defaults', () => {
    localStorage.setItem(STORAGE_KEY, 'not valid json');
    const selection = loadColumnSelection(true);
    expect(selection).toEqual(getDefaultColumnSelection(true));
  });

  it('ignores unknown column keys', () => {
    const saved = { unknownColumn: true, address: false };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    
    const selection = loadColumnSelection(true);
    expect(selection.address).toBe(false);
    expect(selection).not.toHaveProperty('unknownColumn');
  });

  it('forces locked columns to true even if saved as false', () => {
    const saved = { storeNumber: false, name: false };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    
    const selection = loadColumnSelection(true);
    expect(selection.storeNumber).toBe(true);
    expect(selection.name).toBe(true);
  });

  it('forces smCellPhone to false when canViewMobilePhones is false, even if saved as true', () => {
    const saved = { smCellPhone: true };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    
    const selection = loadColumnSelection(false);
    expect(selection.smCellPhone).toBe(false);
  });

  it('handles corrupted storage (array instead of object)', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['not', 'an', 'object']));
    const selection = loadColumnSelection(true);
    expect(selection).toEqual(getDefaultColumnSelection(true));
  });

  it('handles corrupted storage (non-boolean values)', () => {
    const saved = { address: 'yes', city: 123 };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    
    const selection = loadColumnSelection(true);
    // Non-boolean values should be ignored, keeping defaults
    expect(selection.address).toBe(true);
    expect(selection.city).toBe(true);
  });
});

describe('saveColumnSelection', () => {
  it('saves selection to localStorage', () => {
    const selection = { storeNumber: true, address: false };
    saveColumnSelection(selection);
    
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    expect(stored.address).toBe(false);
  });

  it('handles localStorage errors gracefully', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    
    expect(() => saveColumnSelection({ address: false })).not.toThrow();
    setItemSpy.mockRestore();
  });
});

describe('getVisibleColumns', () => {
  it('returns only enabled columns', () => {
    const selection = { storeNumber: true, name: true, address: false, city: true };
    const visible = getVisibleColumns(selection, true);
    
    const ids = visible.map(c => c.id);
    expect(ids).toContain('storeNumber');
    expect(ids).toContain('name');
    expect(ids).toContain('city');
    expect(ids).not.toContain('address');
  });

  it('excludes smCellPhone when canViewMobilePhones is false', () => {
    const selection = { ...getDefaultColumnSelection(true), smCellPhone: true };
    const visible = getVisibleColumns(selection, false);
    
    const ids = visible.map(c => c.id);
    expect(ids).not.toContain('smCellPhone');
  });
});

describe('isSMCellPhoneVisible', () => {
  it('returns true when both conditions are met', () => {
    const selection = { smCellPhone: true };
    expect(isSMCellPhoneVisible(selection, true)).toBe(true);
  });

  it('returns false when canViewMobilePhones is false', () => {
    const selection = { smCellPhone: true };
    expect(isSMCellPhoneVisible(selection, false)).toBe(false);
  });

  it('returns false when smCellPhone is not selected', () => {
    const selection = { smCellPhone: false };
    expect(isSMCellPhoneVisible(selection, true)).toBe(false);
  });
});

// ============================================================
// UI Tests
// ============================================================

describe('PrintableDirectoryView', () => {
  describe('access control', () => {
    it('shows AccessDenied for Viewer role', async () => {
      authMock.authUser.role = 'Viewer';
      mockFetchSuccess();
      renderView();
      
      expect(await screen.findByText(/You don't have access/i)).toBeTruthy();
    });

    it('shows content for Leader role', async () => {
      authMock.authUser.role = 'Leader';
      mockFetchSuccess();
      renderView();
      
      expect(await screen.findByText('Test Store 1')).toBeTruthy();
    });

    it('shows content for Steward role', async () => {
      authMock.authUser.role = 'Steward';
      mockFetchSuccess();
      renderView();
      
      expect(await screen.findByText('Test Store 1')).toBeTruthy();
    });

    it('shows content for Admin role', async () => {
      authMock.authUser.role = 'Admin';
      mockFetchSuccess();
      renderView();
      
      expect(await screen.findByText('Test Store 1')).toBeTruthy();
    });
  });

  describe('Columns button and picker', () => {
    it('renders Columns button with correct aria attributes', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      expect(button).toBeTruthy();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(button.getAttribute('aria-haspopup')).toBe('true');
      expect(button.className).toContain('min-h-[44px]');
    });

    it('opens column picker on click', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      fireEvent.click(button);
      
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('menu', { name: /column visibility/i })).toBeTruthy();
    });

    it('closes column picker on Escape key', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      fireEvent.click(button);
      expect(screen.getByRole('menu')).toBeTruthy();
      
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });
    });

    it('closes column picker on click outside', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      fireEvent.click(button);
      expect(screen.getByRole('menu')).toBeTruthy();
      
      fireEvent.mouseDown(document.body);
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });
    });

    it('shows locked columns notice', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      fireEvent.click(button);
      
      expect(screen.getByText(/# and Store Name are always shown/)).toBeTruthy();
    });

    it('shows checkboxes for toggleable columns', async () => {
      mockFetchSuccess();
      renderView();
      
      const button = await screen.findByRole('button', { name: /columns/i });
      fireEvent.click(button);
      
      const menu = screen.getByRole('menu');
      
      // Should show toggleable columns
      expect(within(menu).getByText('Address')).toBeTruthy();
      expect(within(menu).getByText('SM Work Phone')).toBeTruthy();
      expect(within(menu).getByText('ZIP')).toBeTruthy();
      
      // Should NOT show locked columns as options
      const hasLockedAsOption = within(menu).queryAllByRole('menuitemcheckbox')
        .some(item => item.textContent === '#' || item.textContent === 'Store Name');
      expect(hasLockedAsOption).toBe(false);
    });

    it('toggles column on checkbox click', async () => {
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Open picker and toggle Address off
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      const addressCheckbox = screen.getByRole('menuitemcheckbox', { name: /address/i });
      expect(addressCheckbox.getAttribute('aria-checked')).toBe('true');
      
      fireEvent.click(addressCheckbox);
      expect(addressCheckbox.getAttribute('aria-checked')).toBe('false');
      
      // Verify localStorage was updated
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      expect(stored.address).toBe(false);
    });

    it('Reset to default restores default columns', async () => {
      // Pre-set custom preferences
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: false, smWorkPhone: true }));
      
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      
      // Verify custom state
      expect(screen.getByRole('menuitemcheckbox', { name: /address/i }).getAttribute('aria-checked')).toBe('false');
      expect(screen.getByRole('menuitemcheckbox', { name: /sm work phone/i }).getAttribute('aria-checked')).toBe('true');
      
      // Click reset
      fireEvent.click(screen.getByRole('button', { name: /reset to default/i }));
      
      // Verify defaults restored
      expect(screen.getByRole('menuitemcheckbox', { name: /address/i }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByRole('menuitemcheckbox', { name: /sm work phone/i }).getAttribute('aria-checked')).toBe('false');
      
      // Verify localStorage updated
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      expect(stored.address).toBe(true);
      expect(stored.smWorkPhone).toBe(false);
    });
  });

  describe('canViewMobilePhones permission', () => {
    it('shows SM Cell Phone column when canViewMobilePhones is true', async () => {
      mockFetchSuccess(createExportData({ canViewMobilePhones: true }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Open column picker
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      
      // SM Cell Phone should be in the picker
      expect(screen.getByRole('menuitemcheckbox', { name: /sm cell phone/i })).toBeTruthy();
    });

    it('hides SM Cell Phone from picker when canViewMobilePhones is false', async () => {
      mockFetchSuccess(createExportData({ canViewMobilePhones: false }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Open column picker
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      
      // SM Cell Phone should NOT be in the picker
      expect(screen.queryByRole('menuitemcheckbox', { name: /sm cell phone/i })).toBeNull();
    });

    it('does not render SM Cell Phone column when canViewMobilePhones is false, even if localStorage says enabled', async () => {
      // Save preference with smCellPhone enabled
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ smCellPhone: true }));
      
      mockFetchSuccess(createExportData({ canViewMobilePhones: false }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // The table header should NOT have SM Cell Phone
      const tables = document.querySelectorAll('table');
      expect(tables.length).toBeGreaterThan(0);
      const headerText = tables[0].querySelector('thead')?.textContent || '';
      expect(headerText).not.toContain('SM Cell Phone');
    });

    it('shows mobile notice when canViewMobilePhones is false', async () => {
      mockFetchSuccess(createExportData({ canViewMobilePhones: false }));
      renderView();
      
      expect(await screen.findByText(/mobile numbers restricted/i)).toBeTruthy();
    });
  });

  describe('inline mobile badge rule', () => {
    it('hides inline 📱 badge when SM Cell Phone column is ON', async () => {
      mockFetchSuccess(createExportData({ canViewMobilePhones: true }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // SM Cell Phone is ON by default, so no inline badge
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      expect(tableContent).not.toContain('📱');
    });

    it('shows inline 📱 badge when SM Cell Phone column is OFF but canViewMobilePhones is true', async () => {
      // Turn off SM Cell Phone column
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ smCellPhone: false }));
      
      mockFetchSuccess(createExportData({ canViewMobilePhones: true }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Should show inline badge
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      expect(tableContent).toContain('📱');
    });

    it('does not show inline badge when canViewMobilePhones is false', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ smCellPhone: false }));
      
      mockFetchSuccess(createExportData({ canViewMobilePhones: false }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      expect(tableContent).not.toContain('📱');
    });
  });

  describe('vacant SM handling', () => {
    it('displays VACANT for vacant store manager', async () => {
      mockFetchSuccess(createExportData({ includeVacantSM: true }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Find VACANT text in the table
      const vacantCells = screen.getAllByText('VACANT');
      expect(vacantCells.length).toBeGreaterThan(0);
    });

    it('displays em dash for SM Work Phone and SM Cell Phone when SM is vacant', async () => {
      // Enable SM Work Phone column
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ smWorkPhone: true }));
      
      mockFetchSuccess(createExportData({ includeVacantSM: true, storeCount: 1 }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // The first store has vacant SM, so its phone columns should show —
      const tables = document.querySelectorAll('table');
      const rows = tables[0]?.querySelectorAll('tbody tr') || [];
      expect(rows.length).toBe(1);
      
      // Count em dashes in the row
      const rowText = rows[0]?.textContent || '';
      const dashCount = (rowText.match(/—/g) || []).length;
      expect(dashCount).toBeGreaterThanOrEqual(2); // At least SM Work and SM Cell
    });
  });

  describe('vacant ASM handling', () => {
    it('displays VACANT for vacant assistant managers when column enabled', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ assistantManagers: true }));
      
      mockFetchSuccess(createExportData({ includeVacantASM: true, storeCount: 1 }));
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const vacantCells = screen.getAllByText('VACANT');
      expect(vacantCells.length).toBeGreaterThan(0);
    });
  });

  describe('column visibility in table', () => {
    it('renders only selected columns in table headers', async () => {
      // Turn off some default columns
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ 
        address: false, 
        city: false,
        smCellPhone: false,
      }));
      
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const tables = document.querySelectorAll('table');
      const headerText = tables[0]?.querySelector('thead')?.textContent || '';
      
      // Should have locked columns
      expect(headerText).toContain('#');
      expect(headerText).toContain('Store Name');
      
      // Should NOT have disabled columns
      expect(headerText).not.toContain('Address');
      expect(headerText).not.toContain('City');
      expect(headerText).not.toContain('SM Cell Phone');
      
      // Should still have other default columns
      expect(headerText).toContain('Phone');
      expect(headerText).toContain('Store Manager');
    });

    it('renders optional columns when enabled', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ 
        smWorkPhone: true,
        zip: true,
        storeEmail: true,
      }));
      
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const tables = document.querySelectorAll('table');
      const headerText = tables[0]?.querySelector('thead')?.textContent || '';
      
      expect(headerText).toContain('SM Work Phone');
      expect(headerText).toContain('ZIP');
      expect(headerText).toContain('Store Email');
    });
  });

  describe('mobile card view', () => {
    it('reflects column selection in mobile cards', async () => {
      // Turn off address
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: false }));
      
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Find mobile card view (sm:hidden divs with store data)
      const mobileCards = document.querySelectorAll('.sm\\:hidden .bg-gray-50');
      expect(mobileCards.length).toBeGreaterThan(0);
      
      const cardText = mobileCards[0]?.textContent || '';
      // Address label should not be present
      expect(cardText).not.toContain('Address:');
    });
  });

  describe('localStorage persistence', () => {
    it('persists column selection across renders', async () => {
      mockFetchSuccess();
      const { unmount } = renderView();
      
      await screen.findByText('Test Store 1');
      
      // Toggle a column
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /address/i }));
      
      unmount();
      
      // Re-render
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Open picker and verify state persisted
      fireEvent.click(screen.getByRole('button', { name: /columns/i }));
      expect(screen.getByRole('menuitemcheckbox', { name: /address/i }).getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('phone formatting in table', () => {
    it('displays formatted phone numbers in SM Work Phone column', async () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ smWorkPhone: true }));
      
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Check that formatted phone numbers appear
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      
      // Should have formatted numbers like (213) 555-0200
      expect(tableContent).toMatch(/\(\d{3}\) \d{3}-\d{4}/);
    });

    it('displays formatted phone numbers in SM Cell Phone column', async () => {
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      
      // Should have formatted mobile numbers
      expect(tableContent).toMatch(/\(\d{3}\) \d{3}-\d{4}/);
    });
  });

  describe('suite formatting', () => {
    it('formats suite with comma when it starts with Suite/Ste/Floor/Unit', async () => {
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      // Store 1 has "Suite 100", should be ", Suite 100"
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      expect(tableContent).toContain('100 Main Street, Suite 100');
    });

    it('formats suite with # when it is just a number', async () => {
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 2');
      
      // Store 2 has "200", should be " #200"
      const tables = document.querySelectorAll('table');
      const tableContent = tables[0]?.textContent || '';
      expect(tableContent).toContain('101 Main Street #200');
    });
  });

  describe('print:hidden class', () => {
    it('has print:hidden on the toolbar', async () => {
      mockFetchSuccess();
      renderView();
      
      await screen.findByText('Test Store 1');
      
      const toolbar = document.querySelector('.print\\:hidden');
      expect(toolbar).toBeTruthy();
      
      // Columns button should be inside print:hidden area
      const columnsButton = screen.getByRole('button', { name: /columns/i });
      const printHiddenParent = columnsButton.closest('.print\\:hidden');
      expect(printHiddenParent).toBeTruthy();
    });
  });
});

// ============================================================
// Column Configuration Constants Tests
// ============================================================

describe('PRINT_COLUMNS configuration', () => {
  it('has storeNumber and name as locked columns', () => {
    const locked = PRINT_COLUMNS.filter(c => c.locked);
    expect(locked.map(c => c.id)).toEqual(['storeNumber', 'name']);
  });

  it('has smCellPhone marked as requiring mobile access', () => {
    const smCell = PRINT_COLUMNS.find(c => c.id === 'smCellPhone');
    expect(smCell?.requiresMobileAccess).toBe(true);
  });

  it('has correct default enabled states', () => {
    const defaultOn = PRINT_COLUMNS.filter(c => !c.locked && c.defaultEnabled);
    const defaultOff = PRINT_COLUMNS.filter(c => !c.locked && !c.defaultEnabled);
    
    expect(defaultOn.map(c => c.id)).toContain('address');
    expect(defaultOn.map(c => c.id)).toContain('city');
    expect(defaultOn.map(c => c.id)).toContain('state');
    expect(defaultOn.map(c => c.id)).toContain('phone');
    expect(defaultOn.map(c => c.id)).toContain('storeManager');
    expect(defaultOn.map(c => c.id)).toContain('smCellPhone');
    
    expect(defaultOff.map(c => c.id)).toContain('smWorkPhone');
    expect(defaultOff.map(c => c.id)).toContain('zip');
    expect(defaultOff.map(c => c.id)).toContain('storeEmail');
    expect(defaultOff.map(c => c.id)).toContain('assistantManagers');
    expect(defaultOff.map(c => c.id)).toContain('keyHolders');
  });
});
