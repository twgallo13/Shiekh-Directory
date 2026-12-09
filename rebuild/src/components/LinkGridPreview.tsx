import { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Headphones } from 'lucide-react';
import { Dialog } from './Dialog';
import { gridLayout, type CustomerService } from '../lib/storePageLinks';

export interface PreviewItem {
  key: string;
  label: string;
  featured?: boolean;
}

interface LinkGridPreviewProps {
  items: PreviewItem[];
  max: number;
  customerService: CustomerService;
}

function PreviewCell({ item, className }: { item: PreviewItem; className: string }) {
  return (
    <li className={`${className} flex-col`}>
      <span>{item.label}</span>
      {item.featured && <span className="text-xs text-amber-800"><span aria-hidden="true">★ </span>Featured</span>}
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

  const cell = 'flex items-center justify-center text-center rounded-lg border border-gray-200 bg-white px-2 py-3 text-sm text-gray-900 min-h-[56px]';

  return (
    <div className="space-y-3" data-testid="link-grid-preview">
      <div className="flex items-center justify-between">
        <p className="font-medium text-gray-900">Preview</p>
        <p className="text-sm text-gray-600" aria-label={`${used} of ${layout.max} link spots used`}>
          {used} of {layout.max}
        </p>
      </div>
      <ul className="grid grid-cols-3 gap-2" aria-label="Link buttons">
        {first.map((item) => <PreviewCell key={item.key} item={item} className={cell} />)}
        {layout.hasMore && !expanded && (
          <li>
            <button type="button" onClick={() => setExpanded(true)} className={`${cell} w-full gap-1`} aria-expanded="false">
              More <ChevronDown className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">({layout.hidden} more links)</span>
            </button>
          </li>
        )}
        {expanded && rest.map((item) => <PreviewCell key={item.key} item={item} className={cell} />)}
        {expanded && (
          <li>
            <button type="button" onClick={() => setExpanded(false)} className={`${cell} w-full gap-1`} aria-expanded="true">
              Less <ChevronUp className="w-4 h-4" aria-hidden="true" />
            </button>
          </li>
        )}
      </ul>
      <button
        ref={rowRef}
        type="button"
        onClick={() => setSheetOpen(true)}
        className="w-full flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-gray-50 py-3 font-medium text-gray-900 min-h-[48px]"
      >
        <Headphones className="w-4 h-4" aria-hidden="true" />
        Customer Service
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
