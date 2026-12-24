/**
 * Column configuration for the Print / Export 1-Sheet.
 */

export interface ColumnConfig {
  id: string;
  label: string;
  /** Always shown (locked on) — not toggleable */
  locked: boolean;
  /** Default enabled state for toggleable columns */
  defaultEnabled: boolean;
  /** Requires canViewMobilePhones permission */
  requiresMobileAccess?: boolean;
}

export const PRINT_COLUMNS: ColumnConfig[] = [
  { id: 'storeNumber', label: '#', locked: true, defaultEnabled: true },
  { id: 'name', label: 'Store Name', locked: true, defaultEnabled: true },
  { id: 'address', label: 'Address', locked: false, defaultEnabled: true },
  { id: 'city', label: 'City', locked: false, defaultEnabled: true },
  { id: 'state', label: 'ST', locked: false, defaultEnabled: true },
  { id: 'phone', label: 'Phone', locked: false, defaultEnabled: true },
  { id: 'storeManager', label: 'Store Manager', locked: false, defaultEnabled: true },
  { id: 'smCellPhone', label: 'SM Cell Phone', locked: false, defaultEnabled: true, requiresMobileAccess: true },
  { id: 'smWorkPhone', label: 'SM Work Phone', locked: false, defaultEnabled: false },
  { id: 'zip', label: 'ZIP', locked: false, defaultEnabled: false },
  { id: 'storeEmail', label: 'Store Email', locked: false, defaultEnabled: false },
  { id: 'assistantManagers', label: 'Assistant Managers', locked: false, defaultEnabled: false },
  { id: 'keyHolders', label: 'Key Holders', locked: false, defaultEnabled: false },
];

export const STORAGE_KEY = 'shkdir.printableDirectory.columns.v1';

export type ColumnSelection = Record<string, boolean>;

/**
 * Get the default column selection based on permissions.
 */
export function getDefaultColumnSelection(canViewMobilePhones: boolean): ColumnSelection {
  const selection: ColumnSelection = {};
  for (const col of PRINT_COLUMNS) {
    if (col.locked) {
      selection[col.id] = true;
    } else if (col.requiresMobileAccess && !canViewMobilePhones) {
      selection[col.id] = false;
    } else {
      selection[col.id] = col.defaultEnabled;
    }
  }
  return selection;
}

/**
 * Load column selection from localStorage, with fallback to defaults.
 * Respects canViewMobilePhones permission.
 */
export function loadColumnSelection(canViewMobilePhones: boolean): ColumnSelection {
  const defaults = getDefaultColumnSelection(canViewMobilePhones);
  
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return defaults;
    
    const parsed = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return defaults;
    }
    
    const validColumnIds = new Set(PRINT_COLUMNS.map(c => c.id));
    const result: ColumnSelection = { ...defaults };
    
    for (const [key, value] of Object.entries(parsed)) {
      if (!validColumnIds.has(key)) continue;
      if (typeof value !== 'boolean') continue;
      
      const col = PRINT_COLUMNS.find(c => c.id === key);
      if (!col) continue;
      
      // Locked columns are always on
      if (col.locked) {
        result[key] = true;
        continue;
      }
      
      // Cannot enable mobile-restricted columns without permission
      if (col.requiresMobileAccess && !canViewMobilePhones) {
        result[key] = false;
        continue;
      }
      
      result[key] = value;
    }
    
    return result;
  } catch {
    return defaults;
  }
}

/**
 * Save column selection to localStorage.
 */
export function saveColumnSelection(selection: ColumnSelection): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Get the list of visible columns based on selection and permissions.
 */
export function getVisibleColumns(
  selection: ColumnSelection,
  canViewMobilePhones: boolean
): ColumnConfig[] {
  return PRINT_COLUMNS.filter(col => {
    if (col.requiresMobileAccess && !canViewMobilePhones) return false;
    return selection[col.id] === true;
  });
}

/**
 * Check if SM Cell Phone column is currently visible.
 */
export function isSMCellPhoneVisible(
  selection: ColumnSelection,
  canViewMobilePhones: boolean
): boolean {
  if (!canViewMobilePhones) return false;
  return selection.smCellPhone === true;
}
