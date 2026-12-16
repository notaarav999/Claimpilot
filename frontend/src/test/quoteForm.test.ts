import { describe, expect, it } from 'vitest';
import type { Product } from '../api/types';
import { quoteFields, toRatingInput } from '../quoteForm';

const health = {
  productId: 'health-shield', version: 1, line: 'HEALTH', name: 'Health Shield', coverages: [],
  riders: [{ code: 'MATERNITY', name: 'Maternity cover', loadingPct: 8 }],
  rating: { bandFactors: { age: {}, members: {} }, categoryFactors: { region: { METRO: 1.15, TIER2: 1, TIER3: 0.9 } } },
} as unknown as Product;

describe('quote form derived from the product', () => {
  it('asks for exactly what the rating table uses', () => {
    const f = quoteFields(health);
    expect(f.numeric).toEqual(['age', 'members']);
    expect(f.categorical).toEqual([{ name: 'region', options: ['METRO', 'TIER2', 'TIER3'] }]);
    expect(f.riders.map((r) => r.code)).toEqual(['MATERNITY']);
  });
  it('builds the API input with paise and numbers', () => {
    const input = toRatingInput({ sumInsured: '500000', numeric: { age: '34', members: '2' }, categorical: { region: 'TIER2' }, riders: ['MATERNITY'] });
    expect(input).toEqual({ sumInsuredMinor: 50000000, numeric: { age: 34, members: 2 }, categorical: { region: 'TIER2' }, riders: ['MATERNITY'] });
  });
  it('refuses a blank number instead of sending 0', () => {
    expect(() => toRatingInput({ sumInsured: '1', numeric: { age: '' }, categorical: {}, riders: [] })).toThrow(/age/);
  });
});
