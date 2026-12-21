import { describe, expect, it } from 'vitest';
import { getSpeed } from './vehicleMath.js';

describe('getSpeed', () => {
  it('returns throttle when there is no brake', () => {
    expect(getSpeed({ throttle: 1, brake: 0 })).toBe(1);
  });

  it('returns reverse speed when braking', () => {
    expect(getSpeed({ throttle: 0, brake: 1 })).toBe(-1);
  });
});
