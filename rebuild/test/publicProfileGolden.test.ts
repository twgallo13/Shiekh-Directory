/**
 * P0 (store page admin plan v5): "golden" snapshots of today's public store feed
 * and a staff-leak test. No behavior change is allowed by these tests.
 *
 * Needs the API server on the emulator (same as publicProfile.test.ts).
 * To re-record the golden files on purpose: UPDATE_GOLDEN=1 node --import tsx --test test/publicProfileGolden.test.ts
 * A golden change is a public contract change and needs review.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { getTestDb, seedTestUsers } from './testHelpers';
import { API_BASE, WEEK_HOURS, api } from './storePageHttp';
import { validateAgainst } from './jsonSchemaLite';

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'golden', 'public-profile');
const PUBLIC = 'test-api-token-public-profile';

// Key sets the feed is allowed to return today. Anything else is a leak or a contract change.
const ENVELOPE_KEYS = ['contractVersion', 'generatedAt', 'companyTiles', 'findStoreUrl', 'defaultStoreImageUrl', 'linkGridMax', 'customerService', 'stores'];
const CUSTOMER_SERVICE_KEYS = ['phone', 'email'];
const LIVE_KEYS = [
  'storeNumber', 'status', 'pageEnabled', 'updatedAt', 'name', 'mallOrCenterName', 'address', 'timeZone',
  'phone', 'hours', 'temporaryClosure', 'reviewUrl', 'websiteUrl', 'magentoStoreId', 'blocks',
];
const PAGE_OFF_KEYS = ['storeNumber', 'status', 'pageEnabled', 'name', 'address', 'reviewUrl', 'websiteUrl'];
const RETIRED_KEYS = ['storeNumber', 'status', 'name'];
const LIVE_ADDRESS_KEYS = ['street', 'suite', 'city', 'state', 'zip'];
const OFF_ADDRESS_KEYS = ['city', 'state'];
const HOURS_KEYS = ['weekly', 'exceptions'];
const DAY_KEYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const CLOSURE_KEYS = ['publicExplanation', 'reopensOn'];

type StoreCase = {
  file: string;
  number: string;
  keys: string[];
  seed: (db: FirebaseFirestore.Firestore, id: string) => Promise<void>;
};

const OPENAPI = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'store-landing-page', 'openapi.json'), 'utf8')) as {
  components: { schemas: Record<string, Record<string, unknown>> };
};

const STAMP = '2026-01-15T12:00:00.000Z';

function locationBase(number: string, name: string, lifecycle: string): Record<string, unknown> {
  return {
    kind: 'store',
    storeNumber: number,
    name,
    lifecycle,
    address: { street: '1 Example Way', suite: 'Unit 4', city: 'Exampleton', state: 'CA', zip: '90001', country: 'US' },
    mallOrCenterName: 'Example Mall',
    timeZone: 'America/Los_Angeles',
    mainPhone: '+12135550142',
    phonePublic: true,
    standardHours: WEEK_HOURS,
    regionId: 'golden-region',
    districtId: 'golden-district',
    createdAt: STAMP,
    updatedAt: STAMP,
    updatedBy: 'golden-test',
    version: 1,
  };
}

function pageDoc(pageEnabled: boolean): Record<string, unknown> {
  return {
    pageEnabled,
    reviewUrl: 'https://g.page/r/EXAMPLE9011/review',
    websiteUrl: 'https://www.shiekh.com/stores/example-9011',
    magentoStoreId: '4207',
    version: 1,
    createdAt: STAMP,
    updatedAt: STAMP,
    updatedBy: 'golden-test',
  };
}

const CASES: StoreCase[] = [
  {
    file: 'page-on.json',
    number: '9011',
    keys: LIVE_KEYS,
    seed: async (db, id) => {
      await db.collection('locations').doc(id).set(locationBase('9011', 'Example Store On', 'active'));
      await db.collection('storePages').doc(id).set(pageDoc(true));
      await db.collection(`locations/${id}/hoursExceptions`).doc('holiday-2099').set({
        type: 'holiday', label: 'Example Day', startDate: '2099-07-04', endDate: '2099-07-04', closed: true, intervals: [],
      });
    },
  },
  {
    file: 'page-off.json',
    number: '9012',
    keys: PAGE_OFF_KEYS,
    seed: async (db, id) => {
      await db.collection('locations').doc(id).set(locationBase('9012', 'Example Store Off', 'active'));
      await db.collection('storePages').doc(id).set(pageDoc(false));
    },
  },
  {
    file: 'retired.json',
    number: '9013',
    keys: RETIRED_KEYS,
    seed: async (db, id) => {
      await db.collection('locations').doc(id).set(locationBase('9013', 'Example Store Retired', 'retired'));
      await db.collection('storePages').doc(id).set(pageDoc(true));
    },
  },
  {
    file: 'closed.json',
    number: '9014',
    keys: LIVE_KEYS,
    seed: async (db, id) => {
      await db.collection('locations').doc(id).set(locationBase('9014', 'Example Store Closed', 'active'));
      await db.collection('storePages').doc(id).set(pageDoc(true));
      await db.collection(`locations/${id}/closures`).doc('closure-2099').set({
        reason: 'Example repair',
        publicExplanation: 'Closed for an example repair.',
        startsAt: '2020-01-01T00:00:00.000Z',
        endsAt: '2099-01-10T00:00:00.000Z',
        status: 'active',
      });
    },
  },
  {
    file: 'no-page-doc.json',
    number: '9015',
    keys: PAGE_OFF_KEYS,
    seed: async (db, id) => {
      await db.collection('locations').doc(id).set(locationBase('9015', 'Example Store No Page Doc', 'active'));
    },
  },
];

function docId(number: string): string {
  return `golden-${number}`;
}

async function clearCase(db: FirebaseFirestore.Firestore, number: string): Promise<void> {
  const id = docId(number);
  await db.recursiveDelete(db.collection('locations').doc(id));
  await db.collection('storePages').doc(id).delete();
}

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

describe('public store feed: golden output (P0)', () => {
  before(async () => {
    const health = await fetch(`${API_BASE}/api/health`);
    assert.equal(health.status, 200, 'API server must be running on the emulator');
    await seedTestUsers();
    const db = getTestDb();
    for (const row of CASES) {
      await clearCase(db, row.number);
      await row.seed(db, docId(row.number));
    }
    mkdirSync(GOLDEN_DIR, { recursive: true });
  });

  after(async () => {
    const db = getTestDb();
    for (const row of CASES) await clearCase(db, row.number);
  });

  for (const row of CASES) {
    it(`golden: ${row.file} is unchanged on /stores/:n and /stores`, async () => {
      const single = await api(`/api/public-profile/v1/stores/${row.number}`, PUBLIC);
      assert.equal(single.status, 200);
      assert.equal(single.headers.get('cache-control'), 'no-store');
      const singleBody = await single.json() as { contractVersion: string; generatedAt: string; stores: Array<Record<string, unknown>> };
      assert.equal(singleBody.contractVersion, 'public-profile.v1');
      assert.ok(!Number.isNaN(Date.parse(singleBody.generatedAt)), 'generatedAt is a date');
      assert.equal(singleBody.stores.length, 1);

      const list = await api('/api/public-profile/v1/stores', PUBLIC);
      assert.equal(list.status, 200);
      assert.equal(list.headers.get('cache-control'), 'no-store');
      const listBody = await list.json() as { stores: Array<Record<string, unknown>> };
      const fromList = listBody.stores.find((store) => store.storeNumber === row.number);
      assert.ok(fromList, 'store appears in the list');

      // The real feed must match the published OpenAPI schema (docs cannot drift from the feed).
      assert.deepEqual(validateAgainst(OPENAPI.components.schemas.StoresResponse, singleBody, OPENAPI.components.schemas), [], 'single route vs OpenAPI');
      assert.deepEqual(validateAgainst(OPENAPI.components.schemas.Store, fromList, OPENAPI.components.schemas), [], 'list item vs OpenAPI');

      const actual = pretty(singleBody.stores[0]);
      assert.equal(pretty(fromList), actual, 'list and single routes agree');

      const goldenPath = join(GOLDEN_DIR, row.file);
      if (process.env.UPDATE_GOLDEN === '1') writeFileSync(goldenPath, actual);
      assert.ok(existsSync(goldenPath), `golden file ${row.file} exists (record it with UPDATE_GOLDEN=1)`);
      assert.equal(actual, readFileSync(goldenPath, 'utf8'), `${row.file} changed: the public feed contract moved`);
    });
  }

  it('golden: an unknown store and a bad store number keep their exact error shape', async () => {
    const unknown = await api('/api/public-profile/v1/stores/9099999', PUBLIC);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.headers.get('cache-control'), 'no-store');
    const body = await unknown.json() as { error: Record<string, unknown> };
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message', 'requestId']);
    assert.equal(body.error.code, 'store_not_found');
    assert.equal(body.error.message, 'Store not found.');

    const bad = await api('/api/public-profile/v1/stores/12a', PUBLIC);
    assert.equal(bad.status, 400);
    const badBody = await bad.json() as { error: Record<string, unknown> };
    assert.equal(badBody.error.code, 'invalid_store_number');
  });
});

describe('public store feed: staff-leak test (P0)', () => {
  const SENTINEL = 'SENTINEL_LEAK_9F3A';
  const SENTINEL_STRINGS = [
    `${SENTINEL}_STAFF_NAME`, `${SENTINEL}_manager@staff.example.test`, `${SENTINEL}_UID`, `${SENTINEL}_INTERNAL_NOTE`,
    `${SENTINEL}_UPLOADED_BY`, '+12135550999', `${SENTINEL}_INBOX@staff.example.test`, `${SENTINEL}_CUSTOM_FIELD`,
    `${SENTINEL}_CORRECTION_NOTE`, `${SENTINEL}_USER_EMAIL`, `${SENTINEL}_CONTACT`, `${SENTINEL}_DIRECTIONS`,
    `${SENTINEL}_REGION`, `${SENTINEL}_DISTRICT`,
  ];
  const leakCases = [
    { number: '9021', lifecycle: 'active', pageEnabled: true, keys: LIVE_KEYS },
    { number: '9022', lifecycle: 'active', pageEnabled: false, keys: PAGE_OFF_KEYS },
    { number: '9023', lifecycle: 'retired', pageEnabled: true, keys: RETIRED_KEYS },
  ];
  const extraDocs: Array<{ path: string }> = [];

  async function seed(): Promise<void> {
    const db = getTestDb();
    for (const row of leakCases) {
      const id = docId(row.number);
      await db.recursiveDelete(db.collection('locations').doc(id));
      await db.collection('locations').doc(id).set({
        ...locationBase(row.number, `Leak Probe ${row.number}`, row.lifecycle),
        sharedInboxEmail: `${SENTINEL}_INBOX@staff.example.test`,
        wayfindingDirections: `${SENTINEL}_DIRECTIONS`,
        internalNotes: `${SENTINEL}_INTERNAL_NOTE`,
        lastVerifiedBy: `${SENTINEL}_UID`,
        updatedBy: `${SENTINEL}_UID`,
        manager: `${SENTINEL}_STAFF_NAME`,
        managerPhone: '+12135550999',
        regionId: `${SENTINEL}_REGION`,
        districtId: `${SENTINEL}_DISTRICT`,
        customFields: { shoeSize: `${SENTINEL}_CUSTOM_FIELD` },
      });
      await db.collection('storePages').doc(id).set({
        ...pageDoc(row.pageEnabled),
        uploadedBy: `${SENTINEL}_UPLOADED_BY`,
        updatedBy: `${SENTINEL}_UID`,
        internalNotes: `${SENTINEL}_INTERNAL_NOTE`,
      });
      await db.collection(`locations/${id}/closures`).doc('c1').set({
        reason: `${SENTINEL}_INTERNAL_NOTE`,
        reasonNote: `${SENTINEL}_INTERNAL_NOTE`,
        publicExplanation: 'Closed for an example repair.',
        startsAt: '2020-01-01T00:00:00.000Z',
        endsAt: '2099-01-10T00:00:00.000Z',
        status: row.number === '9021' ? 'active' : 'ended',
        createdBy: `${SENTINEL}_UID`,
      });
    }
    const extras: Array<[string, string, Record<string, unknown>]> = [
      ['people', `${SENTINEL}-person`, {
        fullName: `${SENTINEL}_STAFF_NAME`, workEmail: `${SENTINEL}_manager@staff.example.test`,
        mobilePhone: '+12135550999', homeLocationId: docId('9021'), lifecycle: 'active',
      }],
      ['assignments', `${SENTINEL}-assignment`, {
        personId: `${SENTINEL}-person`, scopeType: 'location', scopeId: docId('9021'), role: 'SM',
        contactNote: `${SENTINEL}_CONTACT`,
      }],
      ['corrections', `${SENTINEL}-correction`, {
        locationId: docId('9021'), storeNumber: '9021', proposedNote: `${SENTINEL}_CORRECTION_NOTE`,
        submittedByEmail: `${SENTINEL}_USER_EMAIL`, status: 'pending',
      }],
      ['users', `${SENTINEL}-user`, {
        email: `${SENTINEL}_USER_EMAIL`, displayName: `${SENTINEL}_STAFF_NAME`, uid: `${SENTINEL}_UID`, role: 'Admin',
      }],
      ['customFields', `${SENTINEL}-field`, { name: 'shoeSize', label: `${SENTINEL}_CUSTOM_FIELD` }],
    ];
    for (const [collection, id, data] of extras) {
      await db.collection(collection).doc(id).set(data);
      extraDocs.push({ path: `${collection}/${id}` });
    }
  }

  before(async () => {
    const health = await fetch(`${API_BASE}/api/health`);
    assert.equal(health.status, 200, 'API server must be running on the emulator');
    await seedTestUsers();
    await seed();
  });

  after(async () => {
    const db = getTestDb();
    for (const row of leakCases) {
      await db.recursiveDelete(db.collection('locations').doc(docId(row.number)));
      await db.collection('storePages').doc(docId(row.number)).delete();
    }
    for (const doc of extraDocs) await db.doc(doc.path).delete();
  });

  function assertKeys(label: string, actual: Record<string, unknown>, allowed: string[], required: string[]): void {
    const keys = Object.keys(actual);
    const extra = keys.filter((key) => !allowed.includes(key));
    assert.deepEqual(extra, [], `${label}: keys outside the allowlist`);
    const missing = required.filter((key) => !keys.includes(key));
    assert.deepEqual(missing, [], `${label}: required keys missing`);
  }

  function assertNoSentinel(label: string, text: string): void {
    for (const sentinel of SENTINEL_STRINGS) {
      assert.equal(text.includes(sentinel), false, `${label}: leaked ${sentinel}`);
    }
    assert.equal(text.includes(SENTINEL), false, `${label}: leaked a sentinel`);
  }

  function checkStore(label: string, store: Record<string, unknown>, row: { keys: string[]; pageEnabled: boolean; lifecycle: string }): void {
    if (row.lifecycle === 'retired') {
      assert.deepEqual(Object.keys(store).sort(), [...RETIRED_KEYS].sort(), label);
      return;
    }
    if (!row.pageEnabled) {
      assert.deepEqual(Object.keys(store).sort(), [...PAGE_OFF_KEYS].sort(), label);
      assert.deepEqual(Object.keys(store.address as object).sort(), [...OFF_ADDRESS_KEYS].sort(), `${label} address`);
      return;
    }
    assertKeys(label, store, LIVE_KEYS, LIVE_KEYS.filter((key) => key !== 'phone' && key !== 'blocks'));
    assert.deepEqual(Object.keys(store.address as object).sort(), [...LIVE_ADDRESS_KEYS].sort(), `${label} address`);
    assert.deepEqual(Object.keys(store.hours as object).sort(), [...HOURS_KEYS].sort(), `${label} hours`);
    assert.deepEqual(Object.keys((store.hours as { weekly: object }).weekly).sort(), [...DAY_KEYS].sort(), `${label} weekly`);
    const closure = store.temporaryClosure as object | null;
    if (closure) assert.deepEqual(Object.keys(closure).sort(), [...CLOSURE_KEYS].sort(), `${label} closure`);
  }

  it('neither route returns any sentinel or any key outside the allowlist', async () => {
    const list = await api('/api/public-profile/v1/stores', PUBLIC);
    assert.equal(list.status, 200);
    const listText = await list.text();
    assertNoSentinel('GET /stores', listText);
    const listBody = JSON.parse(listText) as Record<string, unknown> & { stores: Array<Record<string, unknown>> };
    assertKeys('envelope', listBody, ENVELOPE_KEYS, ['contractVersion', 'generatedAt', 'companyTiles', 'stores']);
    assertKeys('customerService', listBody.customerService as Record<string, unknown>, CUSTOMER_SERVICE_KEYS, CUSTOMER_SERVICE_KEYS);
    assert.ok([3, 6, 9, 12].includes(listBody.linkGridMax as number), 'linkGridMax is 3, 6, 9 or 12');

    for (const row of leakCases) {
      const single = await api(`/api/public-profile/v1/stores/${row.number}`, PUBLIC);
      assert.equal(single.status, 200, row.number);
      const singleText = await single.text();
      assertNoSentinel(`GET /stores/${row.number}`, singleText);
      const singleBody = JSON.parse(singleText) as Record<string, unknown> & { stores: Array<Record<string, unknown>> };
      assertKeys(`envelope ${row.number}`, singleBody, ENVELOPE_KEYS, ['contractVersion', 'generatedAt', 'companyTiles', 'stores']);
      assert.equal(singleBody.stores.length, 1);
      checkStore(`/stores/${row.number}`, singleBody.stores[0], row);

      const fromList = listBody.stores.find((store) => store.storeNumber === row.number);
      assert.ok(fromList, `${row.number} in list`);
      checkStore(`/stores list ${row.number}`, fromList!, row);
    }

    // Every store in the list (including stores seeded by other tests) stays inside the allowlist.
    for (const store of listBody.stores) {
      const keys = Object.keys(store);
      const allowed = store.status === 'Retired' ? RETIRED_KEYS : store.pageEnabled === true ? LIVE_KEYS : PAGE_OFF_KEYS;
      const extra = keys.filter((key) => !allowed.includes(key));
      assert.deepEqual(extra, [], `store ${String(store.storeNumber)} has keys outside the allowlist`);
    }
  });
});
