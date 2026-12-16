import { describe, expect, it } from 'vitest';
import { actionsFor, browserUploadUrl, validateFiles } from '../claimActions';

describe('officer actions', () => {
  it('offers nothing to customers', () => {
    for (const s of ['FNOL', 'ASSESSMENT', 'APPROVED'] as const) expect(Object.values(actionsFor(s, 'CUSTOMER')).some(Boolean)).toBe(false);
  });
  it('offers triage only on FNOL, assessment only while open, settlement only when payable', () => {
    expect(actionsFor('FNOL', 'ASSESSOR')).toEqual({ triage: true, assess: false, approve: false, settle: false });
    expect(actionsFor('INVESTIGATION', 'MANAGER')).toEqual({ triage: false, assess: true, approve: true, settle: false });
    expect(actionsFor('STP_APPROVED', 'ASSESSOR').settle).toBe(true);
    expect(Object.values(actionsFor('SETTLED', 'MANAGER')).some(Boolean)).toBe(false);
    expect(Object.values(actionsFor('REJECTED', 'MANAGER')).some(Boolean)).toBe(false);
  });
});

describe('document validation', () => {
  const f = (name: string, type: string, size: number) => ({ name, type, size });
  it('accepts PDF/JPEG/PNG', () => expect(validateFiles([f('a.pdf', 'application/pdf', 10), f('b.png', 'image/png', 5)])).toBeNull());
  it('rejects other types, empty and oversized files, and too many files', () => {
    expect(validateFiles([f('a.exe', 'application/x-msdownload', 10)])).toMatch(/only PDF/);
    expect(validateFiles([f('a.pdf', 'application/pdf', 0)])).toMatch(/empty/);
    expect(validateFiles([f('a.pdf', 'application/pdf', 11 * 1024 * 1024)])).toMatch(/larger than/);
    expect(validateFiles(Array.from({ length: 11 }, (_, i) => f(`${i}.pdf`, 'application/pdf', 1)))).toMatch(/at most 10/);
  });
});

describe('presigned upload url', () => {
  const signed = 'http://127.0.0.1:8943/bucket/key?X-Amz-Signature=abc';
  it('is routed through the dev proxy only in development', () => {
    expect(browserUploadUrl(signed, true)).toBe('/s3/bucket/key?X-Amz-Signature=abc');
    expect(browserUploadUrl(signed, false)).toBe(signed);
    expect(browserUploadUrl('https://s3.amazonaws.com/b/k?sig=1', true)).toBe('https://s3.amazonaws.com/b/k?sig=1');
  });
});
