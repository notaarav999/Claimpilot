import { describe, expect, it } from 'vitest';
import { rupees, titleCase, toMinor } from '../format';

describe('money', () => {
  it('formats paise as rupees with Indian grouping', () => {
    expect(rupees(123456789)).toBe('₹12,34,567.89');
    expect(rupees(undefined)).toBe('—');
  });
  it('converts typed rupees to paise without floating point drift', () => {
    expect(toMinor('19.99')).toBe(1999); // 19.99 * 100 === 1998.9999999999998 in floating point
    expect(toMinor('1,250')).toBe(125000);
    expect(toMinor('₹ 0.5')).toBe(50);
    expect(toMinor('10.1')).toBe(1010);
  });
  it('rejects amounts that are not money', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1e3']) expect(() => toMinor(bad)).toThrow();
  });
  it('title-cases enum names', () => expect(titleCase('PAYMENT_FAILED')).toBe('Payment failed'));
});
