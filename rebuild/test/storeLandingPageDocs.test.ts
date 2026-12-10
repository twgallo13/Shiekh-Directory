/**
 * P0 docs checks for docs/store-landing-page (no server needed):
 *  - every JSON file parses
 *  - standalone schemas match the OpenAPI schemas
 *  - every example validates against the schema
 *  - no real secrets or real data: only made-up keys, stores 9001-9003, .test emails, 555 phones
 *  - OpenAPI covers both routes, the documented errors and no-store
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { validateAgainst } from './jsonSchemaLite';

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'store-landing-page');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]
  ));
}
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>;

const spec = readJson(join(DOCS, 'openapi.json'));
const components = spec.components.schemas as Record<string, Record<string, unknown>>;

describe('store landing page docs (P0)', () => {
  it('has the skeleton files', () => {
    const names = readdirSync(DOCS).sort();
    for (const name of ['AI-README.md', 'CHANGELOG.md', 'DATA-DICTIONARY.md', 'GUIDE.md', 'examples', 'openapi.json', 'schemas']) {
      assert.ok(names.includes(name), `${name} exists`);
    }
  });

  it('every JSON file parses', () => {
    for (const path of files(DOCS).filter((file) => file.endsWith('.json'))) {
      assert.doesNotThrow(() => readJson(path), path);
    }
  });

  it('OpenAPI documents both routes, no-store, rate limits and every error', () => {
    assert.equal(spec.openapi.startsWith('3.1'), true);
    assert.deepEqual(Object.keys(spec.paths).sort(), ['/api/public-profile/v1/stores', '/api/public-profile/v1/stores/{storeNumber}']);
    for (const [path, item] of Object.entries<any>(spec.paths)) {
      const ok = item.get.responses['200'];
      assert.equal(ok.headers['Cache-Control'].schema.const, 'no-store', path);
      for (const header of ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'X-Request-ID']) {
        assert.ok(ok.headers[header], `${path} ${header}`);
      }
      for (const status of ['401', '403', '429', '500', '503']) assert.ok(item.get.responses[status], `${path} ${status}`);
      assert.ok(item.get.responses['429'].headers['Retry-After'], `${path} 429 Retry-After`);
      assert.ok(item.get.responses['503'].headers['Retry-After'], `${path} 503 Retry-After`);
    }
    const single = spec.paths['/api/public-profile/v1/stores/{storeNumber}'].get.responses;
    assert.ok(single['400'] && single['404']);
  });

  it('standalone schemas match the OpenAPI schemas', () => {
    const map: Record<string, string> = {
      'store.schema.json': 'Store',
      'envelope.schema.json': 'StoresResponse',
      'company-tile.schema.json': 'CompanyTile',
      'error.schema.json': 'Error',
    };
    for (const [file, name] of Object.entries(map)) {
      const standalone = readJson(join(DOCS, 'schemas', file));
      const { $schema: _s, $id: _i, $defs, ...body } = standalone;
      const rewritten = JSON.parse(JSON.stringify(components[name]).replaceAll('#/components/schemas/', '#/$defs/'));
      assert.deepEqual(body, rewritten, `${file} body`);
      const expectedDefs = Object.fromEntries(
        Object.entries(components).filter(([key]) => key !== name),
      );
      assert.deepEqual($defs, JSON.parse(JSON.stringify(expectedDefs).replaceAll('#/components/schemas/', '#/$defs/')), `${file} $defs`);
    }
  });

  it('every example validates, and the OpenAPI inline examples are valid too', () => {
    for (const path of files(join(DOCS, 'examples'))) {
      const body = readJson(path);
      const schema = path.includes('error-') ? components.Error : components.StoresResponse;
      assert.deepEqual(validateAgainst(schema, body, components), [], path);
    }
    for (const item of Object.values<any>(spec.paths)) {
      for (const response of Object.values<any>(item.get.responses)) {
        const content = response.content?.['application/json'];
        if (!content) continue;
        const schema = content.schema.$ref ? components[content.schema.$ref.split('/').pop() as string] : content.schema;
        const samples = content.examples ? Object.values<any>(content.examples).map((e) => e.value) : [content.example];
        for (const sample of samples) assert.deepEqual(validateAgainst(schema, sample, components), []);
      }
    }
  });

  it('the validator really rejects bad data (control)', () => {
    const good = readJson(join(DOCS, 'examples', 'store-page-on.json'));
    const extraKey = structuredClone(good);
    extraKey.stores[0].manager = 'Pat Example';
    // unknown keys are allowed by the schema on purpose; the server leak test is what blocks them
    assert.deepEqual(validateAgainst(components.StoresResponse, extraKey, components), []);
    const missing = structuredClone(good);
    delete missing.stores[0].hours;
    assert.notDeepEqual(validateAgainst(components.StoresResponse, missing, components), []);
    const http = structuredClone(good);
    http.stores[0].reviewUrl = 'http://g.page/r/EXAMPLE9001/review';
    assert.notDeepEqual(validateAgainst(components.StoresResponse, http, components), []);
  });

  it('docs contain only made-up keys, stores, emails and phones', () => {
    for (const path of files(DOCS)) {
      const text = readFileSync(path, 'utf8');
      for (const match of text.match(/shk_[A-Za-z0-9_-]{6,}/g) ?? []) {
        assert.match(match, /^shk_EXAMPLE/, `${path}: key-shaped string ${match}`);
      }
      for (const email of text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) {
        assert.match(email, /@(?:[a-z0-9-]+\.)*test$/i, `${path}: email ${email}`);
      }
      for (const phone of text.match(/\+?1?[ .-]?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g) ?? []) {
        const digits = phone.replace(/\D/g, '');
        assert.equal(digits.slice(-7, -4), '555', `${path}: phone ${phone}`);
      }
      if (path.includes(`${join(DOCS, 'examples')}`)) {
        for (const match of text.match(/"storeNumber": "(\d+)"/g) ?? []) {
          assert.match(match, /"(9001|9002|9003)"/, `${path}: ${match}`);
        }
      }
    }
  });
});
