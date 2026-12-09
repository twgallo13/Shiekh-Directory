import { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Headphones } from 'lucide-react';
import { Dialog } from './Dialog';
import { ButtonIcon } from './ButtonIcon';
import { gridLayout, type CustomerService, type LinkIcon } from '../lib/storePageLinks';

/** What the customer sees on one tile: its icon and its name. No staff tags and no Featured star (QR v4). */
export interface PreviewItem {
  key: string;
  label: string;
  icon?: LinkIcon;
}

interface LinkGridPreviewProps {
  items: PreviewItem[];
  max: number;
  customerService: CustomerService;
}

const bubble = 'flex h-12 w-12 items-center justify-center rounded-xl border border-gray-200 bg-white';

function PreviewCell({ item }: { item: PreviewItem }) {
  return (
    <li className="flex flex-col items-center gap-1 text-center" data-testid="preview-tile">
      <span className={bubble} data-testid={`preview-icon-${item.icon ?? 'standard'}`}><ButtonIcon icon={item.icon ?? 'standard'} size="lg" /></span>
      <span className="text-xs font-medium text-gray-900 break-words">{item.label}</span>
    </li>
  );
}

/** What customers see: 3 per row, More/Less past the max, Customer Service row below. */
export function LinkGridPreview({ items, max, customerService }: LinkGridPreviewProps) {
  const [expanded, setExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const rowRef = useRef<HTMLButtonElement>(null);
  const layout = gridLayout(items.length, max);
  const used = Math.min(items.length, layout.max);
  const first = layout.hasMore ? items.slice(0, layout.shown) : items;
  const rest = layout.hasMore ? items.slice(layout.shown) : [];

  const toggle = 'flex w-full flex-col items-center gap-1 text-center text-xs font-medium text-gray-900 min-h-[44px]';
  const toggleBubble = 'flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-gray-400 bg-gray-100';

  return (
    <div className="space-y-3" data-testid="link-grid-preview">
      <div className="flex items-center justify-between">
        <p className="font-medium text-gray-900">Preview</p>
        <p className="text-sm text-gray-600" aria-label={`${used} of ${layout.max} link spots used`}>
          {used} of {layout.max}
        </p>
      </div>
      <ul className="grid grid-cols-3 gap-x-2 gap-y-3 rounded-lg bg-gray-50 p-3" aria-label="Link buttons">
        {first.map((item) => <PreviewCell key={item.key} item={item} />)}
        {layout.hasMore && !expanded && (
          <li>
            <button type="button" onClick={() => setExpanded(true)} className={toggle} aria-expanded="false">
              <span className={toggleBubble}><ChevronDown className="w-6 h-6" aria-hidden="true" /></span>
              More
              <span className="sr-only">({layout.hidden} more links)</span>
            </button>
          </li>
        )}
        {expanded && rest.map((item) => <PreviewCell key={item.key} item={item} />)}
        {expanded && (
          <li>
            <button type="button" onClick={() => setExpanded(false)} className={toggle} aria-expanded="true">
              <span className={toggleBubble}><ChevronUp className="w-6 h-6" aria-hidden="true" /></span>
              Less
            </button>
          </li>
        )}
      </ul>
      <button
        ref={rowRef}
        type="button"
        onClick={() => setSheetOpen(true)}
        className="w-full flex items-center gap-3 rounded-lg border border-gray-300 bg-white px-3 py-3 text-left text-gray-900 min-h-[48px]"
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100"><Headphones className="w-5 h-5" aria-hidden="true" /></span>
        <span className="flex-1">
          <span className="block font-medium">Customer Service</span>
          <span className="block text-xs text-gray-600">Call or email us</span>
        </span>
        <ChevronRight className="w-4 h-4 text-gray-500" aria-hidden="true" />
      </button>
      <Dialog
        isOpen={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Customer Service"
        size="sm"
        triggerRef={rowRef}
      >
        <div className="flex flex-col gap-3">
          {customerService.phone && (
            <a href={`tel:${customerService.phone.replace(/[^0-9+]/g, '')}`} className="w-full py-2.5 bg-blue-600 text-white rounded-lg font-medium text-center min-h-[44px]">
              Call {customerService.phone}
            </a>
          )}
          <a href={`mailto:${customerService.email}`} className="w-full py-2.5 border border-gray-300 rounded-lg font-medium text-center text-gray-900 min-h-[44px]">
            Email {customerService.email}
          </a>
          <button type="button" onClick={() => setSheetOpen(false)} className="w-full py-2.5 border border-gray-300 rounded-lg font-medium text-gray-700 min-h-[44px]">
            Cancel
          </button>
        </div>
      </Dialog>
    </div>
  );
}
