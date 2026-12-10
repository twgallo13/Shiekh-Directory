import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('Deliberate Failure for CI Verification', () => {
  it('should fail deliberately to verify CI catches failures', () => {
    assert.strictEqual(1, 2, 'This test is deliberately broken to verify CI workflow');
  });
});
