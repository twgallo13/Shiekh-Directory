/**
 * Deliberately broken test to verify CI catches failures.
 * This file should only exist on scratch branches for CI verification.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('CI failure verification', () => {
  it('deliberately fails to prove CI catches failures', () => {
    assert.strictEqual(1 + 1, 999, 'This test is intentionally broken');
  });
});
