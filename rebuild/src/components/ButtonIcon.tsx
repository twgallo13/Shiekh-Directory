import { Calendar, Camera, CreditCard, Crown, Gift, Link2, ShoppingBag, Smartphone, Star, Tag, Undo2 } from 'lucide-react';
import type { LinkIcon } from '../lib/storePageLinks';

const ICON_GLYPHS: Record<LinkIcon, typeof Star> = {
  standard: Link2, star: Star, bag: ShoppingBag, phone: Smartphone, calendar: Calendar, crown: Crown,
  card: CreditCard, camera: Camera, returns: Undo2, gift: Gift, tag: Tag, link: Link2,
};

/** The button's chosen icon (plan §4.5 row summary: icon, name, tags). The name is read by screen readers separately. */
export function ButtonIcon({ icon }: { icon: LinkIcon }) {
  const Glyph = ICON_GLYPHS[icon] ?? Link2;
  return <Glyph className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" data-testid={`icon-${icon}`} />;
}
