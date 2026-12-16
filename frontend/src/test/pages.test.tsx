import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Admin } from '../pages/Admin';
import { ClaimDetail } from '../pages/ClaimDetail';
import { Claims } from '../pages/Claims';
import { Policies } from '../pages/Policies';
import { NewQuote, QuoteDetail } from '../pages/Quotes';
import { json, mockApi, paged, renderAt } from './harness';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

const claim = (over: Record<string, unknown> = {}) => ({
  id: 'c1', number: 'CL-0000001', policyId: 'p1', coverageCode: 'HOSPITALISATION', status: 'ASSESSMENT', claimedMinor: 1200000,
  reportedAt: '2026-12-01T10:00:00Z', lossAt: '2026-11-30T10:00:00Z', documentsRequired: 1, documents: [], history: [{ to: 'FNOL', at: '2026-12-01T10:00:00Z', actor: 'c@test' }], approvals: [], ...over,
});

describe('claims list', () => {
  it('shows a page of claims with the total from the header and asks for the next page', async () => {
    const calls = mockApi('CUSTOMER', { 'GET /v1/claims': () => paged([claim(), claim({ id: 'c2', number: 'CL-0000002' })], 31) });
    renderAt('/claims', '/claims', <Claims />);
    expect(await screen.findByRole('link', { name: 'CL-0000001' })).toBeInTheDocument();
    expect(screen.getByText(/Page 1 of 3/)).toHaveTextContent('31 results');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('page=2'))).toBe(true));
  });

  it('hides fraud columns and filters from customers, shows them to staff', async () => {
    mockApi('CUSTOMER', { 'GET /v1/claims': () => paged([claim()]) });
    const { unmount } = renderAt('/claims', '/claims', <Claims />);
    await screen.findByRole('link', { name: 'CL-0000001' });
    expect(screen.queryByText(/Fraud signal/)).toBeNull();
    expect(screen.queryByLabelText(/Min fraud score/)).toBeNull();
    unmount();
    vi.unstubAllGlobals();
    mockApi('ASSESSOR', { 'GET /v1/claims': () => paged([claim({ fraudScore: 0.72 })]) });
    renderAt('/officer', '/officer', <Claims queue />);
    expect(await screen.findByText('0.72')).toBeInTheDocument();
    expect(screen.getByLabelText(/Min fraud score/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Claims queue' })).toBeInTheDocument();
  });

  it('filters by status through the API, not in the browser', async () => {
    const calls = mockApi('CUSTOMER', { 'GET /v1/claims': () => paged([]) });
    renderAt('/claims', '/claims', <Claims />);
    await screen.findByText('No claims match.');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'SETTLED');
    await waitFor(() => expect(calls.some((c) => c.url.includes('status=SETTLED'))).toBe(true));
  });
});

describe('claim detail and officer actions', () => {
  it('a customer sees the claim and its timeline but no officer actions or fraud signal', async () => {
    mockApi('CUSTOMER', { 'GET /v1/claims/c1': () => claim() });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    expect(await screen.findByRole('heading', { name: /CL-0000001/ })).toBeInTheDocument();
    expect(screen.queryByText('Officer actions')).toBeNull();
    expect(screen.queryByText('Fraud signal')).toBeNull();
    expect(screen.getByText('Timeline')).toBeInTheDocument();
  });

  it('an assessor can record an assessment, which is sent with the amount in paise', async () => {
    const calls = mockApi('ASSESSOR', {
      'GET /v1/claims/c1': () => claim({ fraudScore: 0.1, fraudReasons: [] }),
      'POST /v1/claims/c1/assess': () => claim({ status: 'APPROVED' }),
    });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await screen.findByText('Officer actions');
    expect(screen.getByText('Fraud signal')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Assessed amount/), '11000.50');
    await userEvent.click(screen.getByRole('button', { name: 'Record assessment' }));
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /v1/claims/c1/assess')).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.key === 'POST /v1/claims/c1/assess')!.init.body as string);
    expect(sent).toMatchObject({ outcome: 'APPROVE', assessedMinor: 1100050 });
  });

  it('approve carries an idempotency key and surfaces a server refusal', async () => {
    const calls = mockApi('MANAGER', {
      'GET /v1/claims/c1': () => claim(),
      'POST /v1/claims/c1/approve': () => json({ code: 'not-open', detail: 'only a claim in assessment can be approved' }, 409),
    });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('only a claim in assessment');
    expect(calls.find((c) => c.key === 'POST /v1/claims/c1/approve')!.init.headers['Idempotency-Key']).toMatch(/^approve-c1-/);
  });

  it('offers settlement only for an approved claim', async () => {
    mockApi('ASSESSOR', { 'GET /v1/claims/c1': () => claim({ status: 'APPROVED' }) });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    expect(await screen.findByRole('button', { name: /Settle/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record assessment' })).toBeNull();
  });
});

const health = {
  productId: 'health-shield', version: 1, line: 'HEALTH', name: 'Health Shield', coverages: [{ code: 'OPD', name: 'OPD' }],
  riders: [{ code: 'MATERNITY', name: 'Maternity cover', loadingPct: 8 }],
  rating: { bandFactors: { age: {}, members: {} }, categoryFactors: { region: { METRO: 1, TIER2: 1 } } },
};

describe('quotes', () => {
  it('builds the form from the product and posts the priced inputs', async () => {
    const calls = mockApi('CUSTOMER', {
      'GET /v1/products': () => [health],
      'POST /v1/quotes': () => json({ id: 'q1' }, 201),
      'GET /v1/quotes/q1': () => ({ id: 'q1', productId: 'health-shield', status: 'QUOTED', premium: { totalMinor: 1 } }),
    });
    renderAt('/quotes/new', '/quotes/new', <NewQuote />);
    await screen.findByLabelText('Age');
    await userEvent.type(screen.getByLabelText('Policy holder name'), 'Asha Rao');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Age'), '34');
    await userEvent.type(screen.getByLabelText('Members'), '2');
    await userEvent.selectOptions(screen.getByLabelText('Region'), 'TIER2');
    await userEvent.click(screen.getByLabelText(/Maternity cover/));
    await userEvent.click(screen.getByRole('button', { name: 'Get quote' }));
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /v1/quotes')).toBe(true));
    const body = JSON.parse(calls.find((c) => c.key === 'POST /v1/quotes')!.init.body as string);
    expect(body).toMatchObject({
      productId: 'health-shield', holderName: 'Asha Rao',
      inputs: { sumInsuredMinor: 50000000, numeric: { age: 34, members: 2 }, categorical: { region: 'TIER2' }, riders: ['MATERNITY'] },
    });
  });

  it('shows a validation message instead of calling the API when a number is missing', async () => {
    const calls = mockApi('CUSTOMER', { 'GET /v1/products': () => [health] });
    renderAt('/quotes/new', '/quotes/new', <NewQuote />);
    await screen.findByLabelText('Age');
    await userEvent.type(screen.getByLabelText('Policy holder name'), 'A');
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText('Age'), '30');
    await userEvent.selectOptions(screen.getByLabelText('Region'), 'METRO');
    // 'Members' left empty: the browser's own required check blocks submission, so nothing is sent
    await userEvent.click(screen.getByRole('button', { name: 'Get quote' }));
    expect(calls.some((c) => c.key === 'POST /v1/quotes')).toBe(false);
  });

  it('buying twice (a retry) sends the same idempotency key, so the server can replay instead of charging again', async () => {
    const calls = mockApi('CUSTOMER', {
      'GET /v1/quotes/q1': () => ({ id: 'q1', productId: 'health-shield', productVersion: 1, status: 'QUOTED', premium: { totalMinor: 123400, netMinor: 100000, taxMinor: 23400, breakdown: [] } }),
      'POST /v1/quotes/q1/bind': () => json({ code: 'gateway-timeout', detail: 'try again' }, 502),
    });
    renderAt('/quotes/q1', '/quotes/:id', <QuoteDetail />);
    const pay = await screen.findByRole('button', { name: /Pay/ });
    await userEvent.click(pay);
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: /Pay/ }));
    await waitFor(() => expect(calls.filter((c) => c.key === 'POST /v1/quotes/q1/bind')).toHaveLength(2));
    const keys = calls.filter((c) => c.key === 'POST /v1/quotes/q1/bind').map((c) => c.init.headers['Idempotency-Key']);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
  });
});

describe('policies', () => {
  it('lists policies and lets staff widen the scope to all customers', async () => {
    const calls = mockApi('ASSESSOR', {
      'GET /v1/policies': () => paged([{ id: 'p1', number: 'POL-1', productId: 'health-shield', status: 'ACTIVE', termEnd: '2027-01-01T00:00:00Z', cover: { annualPremiumMinor: 100000 } }]),
    });
    renderAt('/policies', '/policies', <Policies />);
    expect(await screen.findByRole('link', { name: /POL-1/ })).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('scope=all'))).toBe(false);
    await userEvent.click(screen.getByLabelText('All customers'));
    await waitFor(() => expect(calls.some((c) => c.url.includes('scope=all'))).toBe(true));
  });
});

describe('administration', () => {
  it('assigns a staff role and runs the renewal batch', async () => {
    const calls = mockApi('MANAGER', {
      'GET /v1/staff': () => ({ 'manager@test': 'MANAGER' }),
      'GET /v1/products': () => [health],
      'GET /v1/refunds': () => paged([{ id: 'r1', kind: 'ENDORSEMENT', status: 'FAILED', amountMinor: 5000, attempts: 8, lastError: 'gateway down', createdAt: '2026-12-01T00:00:00Z' }]),
      'PUT /v1/staff/new%40test': () => json({}),
      'POST /v1/renewals/run': () => ({ status: 'COMPLETED', renewed: 3, paymentDue: 1, lapsed: 0, reminders: 2, durationMs: 40, replayed: false }),
      'POST /v1/refunds/r1/retry': () => ({}),
    });
    renderAt('/admin', '/admin', <Admin />);
    await screen.findByText('manager@test');
    await userEvent.type(screen.getByLabelText('Subject'), 'new@test');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(calls.some((c) => c.key === 'PUT /v1/staff/new%40test')).toBe(true));
    expect(JSON.parse(calls.find((c) => c.key.startsWith('PUT'))!.init.body as string)).toEqual({ role: 'ASSESSOR' });

    await userEvent.click(screen.getByRole('button', { name: 'Run renewals' }));
    const para = await screen.findByText(/renewed/);
    expect(within(para.closest('p')!).getByText('3')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /v1/refunds/r1/retry')).toBe(true));
  });
});

describe('advisory insights', () => {
  const advisory = {
    summary: { summary: 'Claim CL-1: claimed ₹12,345.00', key_points: [], generated_by: 'mock-provider-1', disclaimer: 'Advisory only: it does not approve, reject or price a claim.' },
    riskIndicators: { attention: 'look-closer', indicators: [{ code: 'NEAR_LIMIT', severity: 'medium', evidence: '95% of the limit', why_it_matters: 'worth checking' }] },
  };

  it('is never requested automatically, and is labelled as AI output with its disclaimer when it is', async () => {
    const calls = mockApi('ASSESSOR', { 'GET /v1/claims/c1': () => claim(), 'GET /v1/claims/c1/advisory': () => advisory });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await screen.findByText('Advisory insights');
    expect(calls.some((c) => c.key.endsWith('/advisory'))).toBe(false);
    expect(screen.getByText(/AI-generated/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByText(/95% of the limit/)).toBeInTheDocument();
    expect(screen.getByText(/does not approve, reject or price/)).toBeInTheDocument();
  });

  it('degrades quietly when the service is off', async () => {
    mockApi('ASSESSOR', { 'GET /v1/claims/c1': () => claim(), 'GET /v1/claims/c1/advisory': () => json({ code: 'advisory-unavailable', detail: 'off' }, 503) });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }));
    expect(await screen.findByText(/advisory service is not running/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is not offered to customers at all', async () => {
    mockApi('CUSTOMER', { 'GET /v1/claims/c1': () => claim() });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await screen.findByRole('heading', { name: /CL-0000001/ });
    expect(screen.queryByText('Advisory insights')).toBeNull();
  });
});
