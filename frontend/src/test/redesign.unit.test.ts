import { describe, expect, it } from 'vitest';
import { lastMonths } from '../api/hooks';
import { crumbsFor } from '../components/Layout';
import { daysUntil, displayName, initials, statusLabel, toLocalInput } from '../format';
import { validateStep, type Draft } from '../pages/ClaimNew';
import { stepFor } from '../pages/ClaimDetail';

const draft = (over: Partial<Draft> = {}): Draft => ({
  policyId: 'p1', coverage: 'OPD', lossAt: '2026-12-10T10:00', description: 'Admitted overnight for a planned procedure.', amount: '15000', payout: 'tok', phone: '', files: [], ...over,
});
const NOW = new Date('2026-12-15T12:00:00').getTime();

describe('format helpers', () => {
  it('toLocalInput gives local clock digits, not UTC (the datetime-local bug)', () => {
    const d = new Date(2026, 11, 15, 9, 5); // local 09:05
    expect(toLocalInput(d)).toBe('2026-12-15T09:05');
    expect(new Date(toLocalInput(d)).getTime()).toBe(d.getTime()); // round-trips exactly in any timezone
  });
  it('counts whole days until a date, negative once past', () => {
    expect(daysUntil('2026-12-25T00:00:00Z', new Date('2026-12-15T00:00:00Z').getTime())).toBe(10);
    expect(daysUntil('2026-12-14T00:00:00Z', new Date('2026-12-15T00:00:00Z').getTime())).toBe(-1);
    expect(daysUntil(undefined)).toBeNull();
  });
  it('makes a friendly name and initials from an email subject', () => {
    expect(displayName('asha.rao@example.test')).toBe('Asha Rao');
    expect(initials('asha.rao@example.test')).toBe('AR');
    expect(initials('manager@x')).toBe('M');
    expect(displayName(undefined)).toBe('there');
  });
  it('words for statuses', () => {
    expect(statusLabel('FNOL')).toBe('Reported');
    expect(statusLabel('STP_APPROVED')).toBe('Auto-approved');
    expect(statusLabel('INVESTIGATION')).toBe('Investigation');
  });
});

describe('claim wizard validation', () => {
  it('requires a policy on step 1', () => expect(validateStep(0, draft({ policyId: '' }))).toHaveProperty('policyId'));
  it('accepts a sensible incident', () => expect(validateStep(1, draft(), NOW)).toEqual({}));
  it('rejects a short description, a missing coverage and a future incident', () => {
    expect(validateStep(1, draft({ description: 'short' }), NOW)).toHaveProperty('description');
    expect(validateStep(1, draft({ coverage: '' }), NOW)).toHaveProperty('coverage');
    expect(validateStep(1, draft({ lossAt: '2026-12-16T10:00' }), NOW).lossAt).toMatch(/future/);
  });
  it('rejects an incident before the policy cover started or after it ended', () => {
    const term = { start: new Date('2026-12-12T00:00:00').toISOString(), end: new Date('2027-12-12T00:00:00').toISOString() };
    expect(validateStep(1, draft({ lossAt: '2026-12-10T10:00' }), NOW, term).lossAt).toMatch(/cover started/);
    expect(validateStep(1, draft({ lossAt: '2026-12-13T10:00' }), NOW, term)).toEqual({});
    expect(validateStep(1, draft({ lossAt: '2026-12-14T10:00' }), NOW, { end: new Date('2026-12-13T00:00:00').toISOString() }).lossAt).toMatch(/ended/);
  });
  it('validates the amount: positive, two decimals at most, and a payout destination', () => {
    expect(validateStep(2, draft({ amount: '' }))).toHaveProperty('amount');
    expect(validateStep(2, draft({ amount: '0' })).amount).toMatch(/more than zero/);
    expect(validateStep(2, draft({ amount: '12.345' }))).toHaveProperty('amount');
    expect(validateStep(2, draft({ amount: '1,250.50' }))).toEqual({});
    expect(validateStep(2, draft({ payout: ' ' }))).toHaveProperty('payout');
  });
  it('validates documents with the same rules the server applies', () => {
    const bad = [{ name: 'a.exe', type: 'application/x-msdownload', size: 10 }] as unknown as File[];
    expect(validateStep(3, draft({ files: bad })).files).toMatch(/only PDF, JPEG and PNG/);
    expect(validateStep(3, draft())).toEqual({});
  });
});

describe('claim progress', () => {
  it('maps each status to a step, and a rejection to a failed decision', () => {
    expect(stepFor('FNOL')).toEqual({ current: 0, failed: false });
    expect(stepFor('INVESTIGATION')).toEqual({ current: 2, failed: false });
    expect(stepFor('STP_APPROVED')).toEqual({ current: 3, failed: false });
    expect(stepFor('REJECTED')).toEqual({ current: 3, failed: true });
    expect(stepFor('SETTLED').current).toBeGreaterThan(4);
  });
});

describe('navigation helpers', () => {
  it('builds breadcrumbs from the URL and calls ids "Details"', () => {
    expect(crumbsFor('/').map((c) => c.label)).toEqual(['Dashboard']);
    expect(crumbsFor('/claims/new').map((c) => c.label)).toEqual(['Dashboard', 'Claims', 'New']);
    expect(crumbsFor('/policies/3f2a').map((c) => c.label)).toEqual(['Dashboard', 'Policies', 'Details']);
    expect(crumbsFor('/admin').at(-1)).toEqual({ label: 'Administration', to: '/admin' });
  });
  it('lists the last N calendar months oldest first, as adjacent half-open ranges', () => {
    const m = lastMonths(3, new Date('2026-12-15T10:00:00Z'));
    expect(m.map((x) => x.label)).toEqual(['Oct', 'Nov', 'Dec']);
    expect(m[0].to).toBe(m[1].from);
    expect(m[2].from).toBe('2026-12-01T00:00:00.000Z');
    expect(m[2].to).toBe('2027-01-01T00:00:00.000Z');
    expect(lastMonths(2, new Date('2026-01-10T00:00:00Z')).map((x) => x.label)).toEqual(['Dec', 'Jan 2026']);
  });
});
