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
    const blocks = publicBlocks([link({ endDate: '2026-12-24' }), link({ id: 'f', featured: true })], tz, new Date('2026-12-25T08:00:00Z'));
    assert.deepEqual(blocks.map((b) => [b.id, b.order, b.status]), [['f', 1, 'active'], ['a1', 2, 'ended']]);
    assert.deepEqual(Object.keys(blocks[0]).sort(), ['endDate', 'featured', 'icon', 'id', 'label', 'order', 'scope', 'source', 'startDate', 'status', 'type', 'url']);
  });
  it('feed drops a bad saved list instead of sending it', () => {
    assert.deepEqual(publicBlocks([link({ url: 'http://x.test' })], tz), []);
    assert.deepEqual(publicBlocks('nope', tz), []);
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
