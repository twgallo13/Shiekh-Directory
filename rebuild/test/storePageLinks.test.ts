import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CUSTOMER_SERVICE_EMAIL,
  DEFAULT_CUSTOMER_SERVICE_PHONE,
  gridLayout,
  linkStatus,
  orderLinks,
  resolveCustomerService,
  resolveLinkGridMax,
  validateCustomerService,
  validateLinkUrl,
  validateStoreLinks,
} from '../src/lib/storePageLinks';
import { publicBlocks } from '../server/routes/publicProfile';
import { buildButtons, countedButtons, shownButtons, validateCompanyOverrides, validateOrder } from '../src/lib/storePageLinks';

const link = (extra: Record<string, unknown> = {}) => ({ id: 'a1', label: 'Event', url: 'https://events.example.test/x', ...extra });

describe('store page links: grid max', () => {
  it('keeps 3, 6, 9 and 12', () => {
    for (const n of [3, 6, 9, 12]) assert.equal(resolveLinkGridMax(n), n);
  });
  it('falls back to 9 when missing or out of range', () => {
    for (const raw of [undefined, null, 0, 2, 4, 5, 13, 15, -9, 9.5, '9', 'nine', NaN, {}, []]) {
      assert.equal(resolveLinkGridMax(raw), 9, String(raw));
    }
  });
});

describe('store page links: grid layout (More / Less)', () => {
  it('9 or fewer links all show, no More', () => {
    for (let n = 0; n <= 9; n += 1) assert.deepEqual(gridLayout(n, 9), { max: 9, shown: n, hidden: 0, hasMore: false });
  });
  it('10 to 12 links show the first 8 and More in the 9th spot', () => {
    for (const n of [10, 11, 12]) assert.deepEqual(gridLayout(n, 9), { max: 9, shown: 8, hidden: n - 8, hasMore: true });
  });
  it('works at each edge of the range', () => {
    assert.deepEqual(gridLayout(4, 3), { max: 3, shown: 2, hidden: 2, hasMore: true });
    assert.deepEqual(gridLayout(6, 6), { max: 6, shown: 6, hidden: 0, hasMore: false });
    assert.deepEqual(gridLayout(12, 12), { max: 12, shown: 12, hidden: 0, hasMore: false });
    assert.deepEqual(gridLayout(11, 'bad'), { max: 9, shown: 8, hidden: 3, hasMore: true });
  });
});

describe('store page links: link check (same as Dynamic QR, https only)', () => {
  it('accepts public https links, port 443 or none', () => {
    for (const url of ['https://events.example.test/a', 'https://www.shiekh.com/x?y=1', 'https://example.test:443/p', 'https://qr.shiekh.store/abc']) {
      assert.equal(validateLinkUrl(url).ok, true, url);
    }
  });
  it('refuses http, scripts, data, user:pass, other ports, IP and local hosts, spaces and long links', () => {
    const bad = [
      'http://example.test/a', 'javascript:alert(1)', 'data:text/html,hi', 'https://user:pass@example.test/',
      'https://user@example.test/', 'https://example.test:8443/', 'https://127.0.0.1/', 'https://10.0.0.5/',
      'https://[::1]/', 'https://localhost/', 'https://printer.local/', 'https://intranet/', 'https://0x7f000001/',
      'https://example.test/a b', 'https://example.test/\n', `https://example.test/${'a'.repeat(500)}`, '', null, 42,
    ];
    for (const url of bad) assert.equal(validateLinkUrl(url).ok, false, String(url));
  });
  it('refuses hosts that end in a dot (Frink O1), such as localhost. and private names', () => {
    for (const url of ['https://localhost./', 'https://printer.local./', 'https://intranet./', 'https://metadata.google.internal./', 'https://www.example.test./a']) {
      const r = validateLinkUrl(url);
      assert.equal(r.ok, false, url);
      if (!r.ok) assert.equal(r.message, 'Link must point to a public website.');
    }
    assert.equal(validateLinkUrl('https://www.example.test/a.').ok, true, 'a dot in the path is fine');
  });
});

describe('store page links: list validation', () => {
  it('fills defaults and keeps order', () => {
    const parsed = validateStoreLinks([link(), link({ id: 'b2', label: '🎉 عرض', featured: true })]);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.links.map((l) => [l.id, l.icon, l.featured, l.startDate]), [['a1', 'standard', false, null], ['b2', 'standard', true, null]]);
  });
  it('refuses bad rows', () => {
    const cases: unknown[] = [
      'x', [null], [link({ label: '' })], [link({ label: 'x'.repeat(41) })], [link({ label: '<b>x</b>' })],
      [link({ icon: '<script>' })], [link({ featured: 'yes' })], [link({ startDate: '2026-02-30' })],
      [link({ startDate: '2026-05-02', endDate: '2026-05-01' })], [link({ extra: 1 })], [link({ url: 'http://example.test' })],
    ];
    for (const c of cases) assert.equal(validateStoreLinks(c).ok, false, JSON.stringify(c));
  });
  it('replaces duplicate or unsafe ids', () => {
    const parsed = validateStoreLinks([link(), link(), link({ id: '../x' })]);
    assert.ok(parsed.ok);
    assert.equal(new Set(parsed.links.map((l) => l.id)).size, 3);
    assert.ok(parsed.links.every((l) => /^[A-Za-z0-9_-]+$/.test(l.id)));
  });
  it('featured only sets the order, with no cap', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({ id: String(n), featured: n % 2 === 1 }));
    assert.deepEqual(orderLinks(rows).map((r) => r.id), ['1', '3', '5', '2', '4']);
  });
});

describe('store page links: event end of day in the store time zone', () => {
  const tz = 'America/Los_Angeles';
  it('stays active until the end of the end date, then ends', () => {
    const l = { startDate: null, endDate: '2026-12-24' };
    assert.equal(linkStatus(l, tz, new Date('2026-12-25T07:59:00Z')), 'active'); // 11:59 PM PST Dec 24
    assert.equal(linkStatus(l, tz, new Date('2026-12-25T08:00:00Z')), 'ended'); // midnight PST Dec 25
  });
  it('uses the store zone, not UTC', () => {
    const l = { startDate: null, endDate: '2026-12-24' };
    assert.equal(linkStatus(l, 'America/New_York', new Date('2026-12-25T05:00:00Z')), 'ended');
    assert.equal(linkStatus(l, tz, new Date('2026-12-25T05:00:00Z')), 'active');
  });
  it('handles the DST change night', () => {
    const l = { startDate: null, endDate: '2026-03-08' };
    assert.equal(linkStatus(l, tz, new Date('2026-03-09T06:59:00Z')), 'active'); // 11:59 PM PDT Mar 8
    assert.equal(linkStatus(l, tz, new Date('2026-03-09T07:00:00Z')), 'ended');
  });
  it('is scheduled before the start date', () => {
    assert.equal(linkStatus({ startDate: '2026-12-26', endDate: null }, tz, new Date('2026-12-25T20:00:00Z')), 'scheduled');
  });
  it('feed blocks carry the status from the store zone', () => {
    const blocks = publicBlocks({ links: [link({ endDate: '2026-12-24' }), link({ id: 'f', featured: true })] }, NO_FIXED, tz, new Date('2026-12-25T08:00:00Z'));
    assert.deepEqual(blocks.map((b) => [b.id, b.order, b.status]), [['f', 1, 'active'], ['a1', 2, 'ended']]);
    assert.deepEqual(Object.keys(blocks[0]).sort(), ['endDate', 'featured', 'icon', 'id', 'label', 'order', 'scope', 'source', 'startDate', 'status', 'type', 'url']);
  });
  it('feed sends no blocks when the store changed nothing, and drops a bad saved list', () => {
    assert.deepEqual(publicBlocks({}, FIXED, tz), []);
    assert.deepEqual(publicBlocks(null, FIXED, tz), []);
    assert.deepEqual(publicBlocks({ links: [link({ url: 'http://x.test' })] }, NO_FIXED, tz), []);
  });
  it('feed sends the full list (review, shop, company, store) in page order, without hidden links', () => {
    const blocks = publicBlocks({
      links: [link()],
      order: ['store:a1', 'shop', 'company:rewards', 'review'],
      companyOverrides: { instagram: { hidden: true }, rewards: { label: 'Store rewards', moved: true } },
    }, FIXED, tz);
    assert.deepEqual(blocks.map((b) => [b.id, b.type, b.scope]), [
      ['review', 'review', 'store'], ['a1', 'link', 'store'], ['shop', 'shop', 'store'], ['rewards', 'link', 'company'],
    ]);
    assert.equal(blocks[3].label, 'Store rewards');
    assert.equal(blocks[2].url, null);
  });
});

const COMPANY = [
  { key: 'rewards' as const, label: 'Rewards', url: 'https://www.shiekh.com/rewards', show: true },
  { key: 'instagram' as const, label: 'Instagram', url: 'https://www.instagram.com/shiekh', show: true },
  { key: 'card' as const, label: 'Card', url: null, show: true },
  { key: 'returns' as const, label: 'Returns', url: 'https://www.shiekh.com/returns', show: false },
];
const FIXED = { reviewUrl: 'https://g.page/r/x/review', shopVisible: true, company: COMPANY };
const NO_FIXED = { reviewUrl: null, shopVisible: false, company: [] };

describe('one ordered button list (admin list = preview = cap = feed)', () => {
  const base = { reviewUrl: 'https://g.page/r/x/review', shopVisible: true, reviewFeatured: true, company: COMPANY, links: [], order: [], overrides: {}, timeZone: 'America/Los_Angeles' };
  it('default order: review (featured), shop, company links with a link that are on, then store links', () => {
    const b = buildButtons({ ...base, links: [{ id: 's1', label: 'Mine', url: 'https://example.test/', icon: 'standard', featured: false, startDate: null, endDate: null }] });
    assert.deepEqual(b.map((x) => x.ref), ['review', 'shop', 'company:rewards', 'company:instagram', 'store:s1']);
    assert.equal(b[0].label, 'Review us');
    assert.equal(b[1].label, 'Shop this store');
  });
  it('review and shop move with the order list; an unlisted button goes right after its default neighbor', () => {
    const b = buildButtons({ ...base, reviewFeatured: false, order: ['company:instagram', 'shop', 'review'] });
    assert.deepEqual(b.map((x) => x.ref), ['company:instagram', 'shop', 'company:rewards', 'review']);
  });
  it('hidden company links go to the end, tagged hidden, and do not count toward 12', () => {
    const b = buildButtons({ ...base, overrides: { rewards: { hidden: true } } });
    assert.equal(b[b.length - 1].ref, 'company:rewards');
    assert.equal(b[b.length - 1].hidden, true);
    assert.equal(countedButtons(b), 3);
    assert.equal(shownButtons(b).length, 3);
  });
  it('a changed or moved company link is Custom; Use company default (no override) is not', () => {
    assert.equal(buildButtons({ ...base, overrides: { rewards: { label: 'Ours' } } }).find((x) => x.ref === 'company:rewards')?.custom, true);
    assert.equal(buildButtons({ ...base, overrides: { rewards: { moved: true } } }).find((x) => x.ref === 'company:rewards')?.custom, true);
    assert.equal(buildButtons(base).find((x) => x.ref === 'company:rewards')?.custom, false);
  });
  it('validates company changes and order', () => {
    assert.equal(validateCompanyOverrides({ nope: { hidden: true } }).ok, false);
    assert.equal(validateCompanyOverrides({ rewards: { url: 'http://x.test' } }).ok, false);
    assert.equal(validateCompanyOverrides({ rewards: { icon: '<script>' } }).ok, false);
    assert.equal(validateCompanyOverrides({ rewards: { extra: 1 } }).ok, false);
    assert.deepEqual(validateCompanyOverrides({ rewards: { hidden: false } }), { ok: true, overrides: {} });
    assert.equal(validateOrder(['review', 'review']).ok, false);
    assert.equal(validateOrder(['company:nope']).ok, false);
    assert.equal(validateOrder(['store:../x']).ok, false);
    assert.equal(validateOrder(['review', 'shop', 'company:app', 'store:a1']).ok, true);
  });
});

describe('Customer Service', () => {
  it('defaults email to support@shiekh.com and allows an empty phone (email only)', () => {
    const parsed = validateCustomerService({ phone: '', email: '' });
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.value, { phone: '', email: DEFAULT_CUSTOMER_SERVICE_EMAIL });
  });
  it('reader default when nothing is saved uses the company phone', () => {
    assert.deepEqual(resolveCustomerService(undefined), { phone: DEFAULT_CUSTOMER_SERVICE_PHONE, email: 'support@shiekh.com' });
    assert.equal(DEFAULT_CUSTOMER_SERVICE_PHONE, '1-888-574-4354');
  });
  it('refuses bad values', () => {
    for (const bad of [null, [], { phone: 'call me', email: 'a@b.co' }, { phone: '', email: 'not-an-email' }, { phone: '', email: 'a@b.co', extra: 1 }, { phone: 5, email: 'a@b.co' }]) {
      assert.equal(validateCustomerService(bad).ok, false, JSON.stringify(bad));
    }
  });
});
