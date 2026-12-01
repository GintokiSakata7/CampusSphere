import { describe, expect, it } from 'vitest';
import { EXTERNAL_ACCESS_TYPES, INTERNAL_ROLES, ROLES } from './roles.js';

describe('canonical CampusBridge roles', () => {
  it('keeps four internal roles and recruiter as restricted external access', () => {
    expect(INTERNAL_ROLES).toHaveLength(4);
    expect(EXTERNAL_ACCESS_TYPES).toEqual(['recruiter']);
    expect(ROLES).toHaveLength(5);
  });
});
