/**
 * Format a phone number for display.
 * - 10-digit US: (213) 555-0999
 * - 11-digit US (1 + 10): (213) 555-0999
 * - Other: trimmed raw value
 * - Empty/null: em dash (—)
 */
export function formatPhoneDisplay(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '—';
  
  const digits = raw.replace(/[^\d]/g, '');
  
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  
  const trimmed = raw.trim();
  return trimmed || '—';
}

/**
 * Extract last 4 digits of a phone number for the mobile badge.
 */
export function phoneLast4(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const digits = raw.replace(/[^\d]/g, '');
  return digits.slice(-4);
}
