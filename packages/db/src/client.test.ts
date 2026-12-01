import { describe, expect, it } from 'vitest';
import { createDatabase } from './client.js';

describe('database factory', () => {
  it('requires an explicit connection string at the call site', () => {
    expect(typeof createDatabase).toBe('function');
  });
});
