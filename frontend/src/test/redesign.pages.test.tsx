import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal, ToastProvider, useToast } from '../components/ui';
import { ClaimDetail } from '../pages/ClaimDetail';
import { ClaimNew } from '../pages/ClaimNew';
import { Documents } from '../pages/Documents';
import { Notifications } from '../pages/Notifications';
import { Policies } from '../pages/Policies';
import { Settings } from '../pages/Settings';
import { type Handler, json, mockApi, mountApp, paged, renderAt } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

const params = (url: string) => new URL(url, 'http://x').searchParams;

/** A claims endpoint whose totals depend on the filter asked for, like the real one. */
const claimsApi = (byStatus: Record<string, number>, settled: unknown[] = []): Handler => (url) => {
  const p = params(url);
  const s = p.get('status');
  if (s === 'SETTLED' && p.get('size') === '200') return paged(settled, settled.length, 1, 200);
  if (p.get('minFraudScore')) return paged([], 4);
  if (p.get('reportedFrom')) return paged([], 2);
  if (p.get('coverageCode')) return paged([], 5);
  if (s) return paged([], byStatus[s] ?? 0);
  return paged([claim()], Object.values(byStatus).reduce((a, b) => a + b, 0));
};
const claim = (over: Record<string, unknown> = {}) => ({
  id: 'c1', number: 'CL-0000001', policyId: 'p1', coverageCode: 'OPD', status: 'ASSESSMENT', claimedMinor: 1200000, fraudScore: 0.4,
  reportedAt: '2026-12-01T10:00:00Z', lossAt: '2026-11-30T10:00:00Z', documentsRequired: 1, documents: [], history: [{ to: 'FNOL', at: '2026-12-01T10:00:00Z', actor: 'c@test' }], approvals: [], ...over,
});
const policySummary = { id: 'p1', number: 'POL-1', productId: 'health-shield', status: 'ACTIVE', holderName: 'Asha', termStart: '2026-01-01T00:00:00Z', termEnd: '2027-01-01T00:00:00Z' };
const policyDetail = { ...policySummary, cover: { annualPremiumMinor: 1624860, coverage: { productVersion: 1, inputs: { sumInsuredMinor: 50000000 }, coverages: [{ code: 'OPD', name: 'Outpatient', limitMinor: 100000, deductibleMinor: 0 }] } } };

describe('application shell', () => {
  const base = { 'GET /v1/claims': claimsApi({}), 'GET /v1/policies': () => paged([]), 'GET /v1/quotes': () => paged([]), 'GET /v1/products': () => [] };

  it('shows a customer the customer navigation and nothing operational', async () => {
    mountApp('/', 'CUSTOMER', base);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const name of ['Dashboard', 'Policies', 'Quotes', 'Claims', 'Report a claim', 'Documents', 'Notifications', 'Settings']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    for (const name of ['Claims queue', 'Analytics', 'Administration']) expect(within(nav).queryByRole('link', { name })).toBeNull();
  });

  it('gives a manager the operations links and the administrator dashboard', async () => {
    mountApp('/', 'MANAGER', { ...base, 'GET /v1/products': () => [{ coverages: [{ code: 'OPD', name: 'Outpatient' }] }] });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const name of ['Claims queue', 'Analytics', 'Administration']) expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Operations overview' })).toBeInTheDocument();
  });

  it('routes each role to its own dashboard', async () => {
    mountApp('/', 'ASSESSOR', base);
    expect(await screen.findByRole('heading', { name: 'Claims workbench' })).toBeInTheDocument();
  });

  it('sends a customer who types /admin or /officer back to their dashboard', async () => {
    mountApp('/admin', 'CUSTOMER', base);
    expect(await screen.findByRole('heading', { name: /Welcome back/ })).toBeInTheDocument();
  });

  it('turns the header search into the real list filters', async () => {
    const calls = mountApp('/', 'CUSTOMER', base);
    const box = await screen.findByLabelText('Search policies and claims');
    await userEvent.type(box, 'POL-12{Enter}');
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /v1/policies' && c.url.includes('number=POL-12'))).toBe(true));
    await userEvent.type(screen.getByLabelText('Search policies and claims'), 'CL-77{Enter}');
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /v1/claims' && c.url.includes('number=CL-77'))).toBe(true));
  });

  it('shows who is signed in with their role, and signing out clears the session', async () => {
    mountApp('/', 'ASSESSOR', base);
    await userEvent.click(await screen.findByRole('button', { name: /assessor@test/ }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Claims officer')).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(sessionStorage.getItem('claimpilot.token')).toBeNull();
  });

  it('collapses the sidebar and remembers it', async () => {
    mountApp('/', 'CUSTOMER', base);
    await userEvent.click(await screen.findByRole('button', { name: 'Collapse sidebar' }));
    expect(document.querySelector('.shell')).toHaveClass('collapsed');
    expect(localStorage.getItem('claimpilot.sidebar')).toBe('collapsed');
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  it('opens the navigation drawer on small screens', async () => {
    mountApp('/', 'CUSTOMER', base);
    await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    expect(document.querySelector('.shell')).toHaveClass('open');
  });

  it('shows the breadcrumb trail', async () => {
    mountApp('/claims/new', 'CUSTOMER', { ...base, 'GET /v1/policies': () => paged([]) });
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Claims' })).toBeInTheDocument();
    expect(within(crumbs).getByText('New')).toHaveAttribute('aria-current', 'page');
  });
});

describe('dashboards use the API, not fixed numbers', () => {
  it('customer: counts, status split, recent claims and renewals all come from responses', async () => {
    mountApp('/', 'CUSTOMER', {
      'GET /v1/claims': claimsApi({ ASSESSMENT: 3, SETTLED: 2, REJECTED: 1 }),
      'GET /v1/policies': (url) => (params(url).get('size') === '1' ? paged([], 7) : paged([policySummary])),
      'GET /v1/quotes': () => paged([], 4),
    });
    const active = (await screen.findByText('Active policies')).closest('a')!;
    await waitFor(() => expect(within(active).getByText('7')).toBeInTheDocument());
    expect(within(screen.getByText('Open quotes').closest('a')!).getByText('4')).toBeInTheDocument();
    expect(within(screen.getByText('Total claims').closest('a')!).getByText('6')).toBeInTheDocument();
    expect(within(screen.getByText('Claims in progress').closest('a')!).getByText('3')).toBeInTheDocument(); // 6 - 2 settled - 1 rejected
    expect(await screen.findByRole('link', { name: 'POL-1' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'CL-0000001' })).toBeInTheDocument();
  });

  it('officer: queue metrics per status, and it states what the API cannot provide', async () => {
    mountApp('/', 'ASSESSOR', { 'GET /v1/claims': claimsApi({ FNOL: 5, ASSESSMENT: 8, INVESTIGATION: 2, APPROVED: 1, STP_APPROVED: 3 }) });
    const review = (await screen.findByText('Pending review')).closest('a')!;
    await waitFor(() => expect(within(review).getByText('8')).toBeInTheDocument());
    expect(within(screen.getByText('Awaiting documents').closest('a')!).getByText('5')).toBeInTheDocument();
    expect(within(screen.getByText('Ready to pay out').closest('a')!).getByText('4')).toBeInTheDocument(); // APPROVED + STP_APPROVED
    expect(within(screen.getByText('High fraud signal').closest('a')!).getByText('4')).toBeInTheDocument();
    expect(screen.getByText(/My assigned claims/)).toBeInTheDocument();
  });

  it('administrator: settlement amount is summed from settled claims, and missing data is named, not invented', async () => {
    mountApp('/', 'MANAGER', {
      'GET /v1/claims': claimsApi({ SETTLED: 2, ASSESSMENT: 1 }, [claim({ id: 's1', status: 'SETTLED', approvedMinor: 100000 }), claim({ id: 's2', status: 'SETTLED', approvedMinor: 250000 })]),
      'GET /v1/policies': () => paged([], 24),
      'GET /v1/products': () => [{ coverages: [{ code: 'OPD', name: 'Outpatient' }] }],
    });
    expect(await screen.findByText(/₹3,500\.00 across 2 settled claims/)).toBeInTheDocument();
    expect(within((await screen.findByText('Active policies')).closest('a')!).getByText('24')).toBeInTheDocument();
    expect(screen.getByText(/Total customers: there is no customer-count endpoint/)).toBeInTheDocument();
    expect(screen.getByText(/Employee workload/)).toBeInTheDocument();
  });

  it('shows an error state with a retry instead of fake numbers when the API fails', async () => {
    mountApp('/', 'CUSTOMER', {
      'GET /v1/claims': () => json({ code: 'boom', detail: 'database is down' }, 500),
      'GET /v1/policies': () => json({ code: 'boom', detail: 'database is down' }, 500),
      'GET /v1/quotes': () => json({ code: 'boom', detail: 'database is down' }, 500),
    });
    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(/database is down/);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('policies', () => {
  it('reads coverage figures from each policy record, because the list has none (regression)', async () => {
    mockApi('CUSTOMER', { 'GET /v1/policies': () => paged([policySummary]), 'GET /v1/policies/p1': () => policyDetail });
    renderAt('/policies', '/policies', <Policies />);
    expect(await screen.findByText('₹16,248.60')).toBeInTheDocument();
    expect(screen.getByText('₹5,00,000.00')).toBeInTheDocument();
    expect(screen.getByText('Coverage amount')).toBeInTheDocument(); // card layout is the default
    expect(screen.getByText('Coverages').nextSibling).toHaveTextContent('1');
  });

  it('switches between the card and table layouts and remembers the choice', async () => {
    localStorage.removeItem('claimpilot.policyView');
    mockApi('CUSTOMER', { 'GET /v1/policies': () => paged([policySummary]), 'GET /v1/policies/p1': () => policyDetail });
    renderAt('/policies', '/policies', <Policies />);
    expect(await screen.findByRole('link', { name: /POL-/ })).toHaveClass('policy-card');
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('columnheader', { name: 'Annual premium' })).toBeInTheDocument();
    expect(localStorage.getItem('claimpilot.policyView')).toBe('table');
    await userEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(screen.queryByRole('columnheader', { name: 'Annual premium' })).not.toBeInTheDocument();
    localStorage.removeItem('claimpilot.policyView');
  });

  it('filters by status through the API', async () => {
    const calls = mockApi('CUSTOMER', { 'GET /v1/policies': () => paged([]) });
    renderAt('/policies', '/policies', <Policies />);
    await userEvent.click(await screen.findByRole('button', { name: 'Lapsed' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('status=LAPSED'))).toBe(true));
    expect(screen.getByRole('button', { name: 'Lapsed' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('claim wizard', () => {
  const routes = (extra: Record<string, Handler> = {}): Record<string, Handler> => ({
    'GET /v1/policies': () => paged([policySummary]),
    'GET /v1/policies/p1': () => policyDetail,
    ...extra,
  });
  const next = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  const toAmountStep = async () => {
    await next(); // policy -> incident
    await waitFor(() => expect(screen.getByLabelText('Coverage')).toHaveValue('OPD'));
    await userEvent.type(screen.getByLabelText(/What happened/), 'Admitted overnight for a planned procedure.');
    await next();
  };

  it('offers the coverages of the chosen policy (this was empty before: the list has no cover block)', async () => {
    mockApi('CUSTOMER', routes());
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/CP|POL-1/);
    await next();
    expect(await screen.findByRole('option', { name: 'Outpatient' })).toBeInTheDocument();
  });

  it('blocks a step until it is valid, and says why', async () => {
    mockApi('CUSTOMER', routes());
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/POL-1/);
    await next();
    await screen.findByLabelText(/What happened/);
    await next();
    expect(await screen.findByText(/at least a sentence/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Amount claimed/)).toBeNull(); // still on the incident step
  });

  it('submits the claim once, with an idempotency key, the chosen coverage and the amount in paise', async () => {
    const calls = mockApi('CUSTOMER', routes({
      'POST /v1/claims': () => json({ claim: { id: 'c9', number: 'CL-0000009', claimedMinor: 1500000 }, uploads: [] }, 201),
    }));
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/POL-1/);
    await toAmountStep();
    await userEvent.type(await screen.findByLabelText(/Amount claimed/), '15000');
    await next(); // -> documents
    await next(); // -> review
    expect(await screen.findByText('₹15,000.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
    expect(await screen.findByText(/Claim CL-0000009 submitted/)).toBeInTheDocument();
    const post = calls.find((c) => c.key === 'POST /v1/claims')!;
    expect(post.init.headers['Idempotency-Key']).toMatch(/^fnol-/);
    expect(JSON.parse(post.init.body as string)).toMatchObject({ policyId: 'p1', coverageCode: 'OPD', claimedMinor: 1500000 });
  });

  it('uploads each attached document to its presigned URL and confirms it', async () => {
    const calls = mockApi('CUSTOMER', routes({
      'POST /v1/claims': () => json({ claim: { id: 'c9', number: 'CL-0000009' }, uploads: [{ documentId: 'd1', url: 'https://files.example.test/bucket/d1?sig=1', headers: { 'content-type': ['application/pdf'], host: ['files.example.test'] } }] }, 201),
      'PUT https://files.example.test/bucket/d1': () => new Response(null, { status: 200 }),
      'POST /v1/claims/c9/documents/d1/uploaded': () => ({ id: 'c9', number: 'CL-0000009', status: 'TRIAGE' }),
    }));
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/POL-1/);
    await toAmountStep();
    await userEvent.type(await screen.findByLabelText(/Amount claimed/), '100');
    await next();
    await userEvent.upload(screen.getByLabelText('Supporting documents'), new File(['%PDF'], 'bill.pdf', { type: 'application/pdf' }));
    expect(screen.getByText('bill.pdf')).toBeInTheDocument();
    await next();
    await userEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
    await screen.findByText(/Claim CL-0000009 submitted/);
    const put = calls.find((c) => c.key === 'PUT https://files.example.test/bucket/d1')!;
    expect(put.init.headers['content-type']).toBe('application/pdf');
    expect(put.init.headers).not.toHaveProperty('host'); // the browser sets Host itself
    expect(calls.some((c) => c.key === 'POST /v1/claims/c9/documents/d1/uploaded')).toBe(true);
  });

  it('rejects a file type the server would refuse, before anything is sent', async () => {
    const calls = mockApi('CUSTOMER', routes());
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/POL-1/);
    await toAmountStep();
    await userEvent.type(await screen.findByLabelText(/Amount claimed/), '100');
    await next();
    await userEvent.upload(screen.getByLabelText('Supporting documents'), new File(['x'], 'run.exe', { type: 'application/x-msdownload' }), { applyAccept: false });
    await next();
    expect(await screen.findByText(/only PDF, JPEG and PNG/)).toBeInTheDocument();
    expect(calls.some((c) => c.key === 'POST /v1/claims')).toBe(false);
  });

  it('shows the server refusal and keeps the claim data when submission fails', async () => {
    mockApi('CUSTOMER', routes({ 'POST /v1/claims': () => json({ code: 'not-covered', detail: 'the policy had no cover on that date' }, 422) }));
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    await screen.findByText(/POL-1/);
    await toAmountStep();
    await userEvent.type(await screen.findByLabelText(/Amount claimed/), '100');
    await next();
    await next();
    await userEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no cover on that date/);
    expect(screen.getByRole('button', { name: 'Submit claim' })).toBeEnabled(); // can try again
  });

  it('says so when there is no active policy to claim on', async () => {
    mockApi('CUSTOMER', { 'GET /v1/policies': () => paged([]) });
    renderAt('/claims/new', '/claims/new', <ClaimNew />);
    expect(await screen.findByText('You need an active policy')).toBeInTheDocument();
  });
});

describe('claim detail confirmations', () => {
  it('asks before paying out, and only then settles', async () => {
    const calls = mockApi('ASSESSOR', { 'GET /v1/claims/c1': () => claim({ status: 'APPROVED', approvedMinor: 1200000 }), 'POST /v1/claims/c1/settle': () => claim({ status: 'SETTLED' }) });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await userEvent.click(await screen.findByRole('button', { name: /Settle/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('₹12,000.00');
    expect(calls.some((c) => c.key === 'POST /v1/claims/c1/settle')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm payout' }));
    await waitFor(() => expect(calls.some((c) => c.key === 'POST /v1/claims/c1/settle')).toBe(true));
  });

  it('asks before recording a rejection', async () => {
    const calls = mockApi('ASSESSOR', { 'GET /v1/claims/c1': () => claim(), 'POST /v1/claims/c1/assess': () => claim({ status: 'REJECTED' }) });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    await userEvent.selectOptions(await screen.findByLabelText('Outcome'), 'REJECT');
    await userEvent.click(screen.getByRole('button', { name: 'Record assessment' }));
    expect(calls.some((c) => c.key === 'POST /v1/claims/c1/assess')).toBe(false);
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record rejection' }));
    await waitFor(() => expect(JSON.parse(calls.find((c) => c.key === 'POST /v1/claims/c1/assess')!.init.body as string)).toMatchObject({ outcome: 'REJECT' }));
  });

  it('shows the progress of the claim, a rejection as failed, and the newest history first', async () => {
    mockApi('CUSTOMER', { 'GET /v1/claims/c1': () => claim({ status: 'REJECTED', history: [{ to: 'FNOL', at: '2026-12-01T10:00:00Z', actor: 'a' }, { to: 'REJECTED', at: '2026-12-02T10:00:00Z', actor: 'b' }] }) });
    renderAt('/claims/c1', '/claims/:id', <ClaimDetail />);
    const steps = await screen.findByRole('list', { name: 'Claim progress' });
    expect(within(steps).getByText('Rejected').closest('li')).toHaveClass('failed');
    const items = within(screen.getByText('Timeline').closest('section')!).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Rejected');
  });
});

describe('workspace pages', () => {
  it('documents: lists files of the visible claims, and is honest that there is no download', async () => {
    mockApi('CUSTOMER', {
      'GET /v1/claims': () => paged([claim()]),
      'GET /v1/claims/c1': () => claim({ documents: [{ id: 'd1', fileName: 'bill.pdf', contentType: 'application/pdf', sizeBytes: 2048, uploaded: true }] }),
    });
    renderAt('/documents', '/documents', <Documents />);
    expect(await screen.findByText('bill.pdf')).toBeInTheDocument();
    expect(screen.getByText(/no download link yet/)).toBeInTheDocument();
  });

  it('notifications: shows real claim activity and says there is no in-app inbox', async () => {
    mockApi('CUSTOMER', { 'GET /v1/claims': () => paged([claim()]), 'GET /v1/claims/c1': () => claim({ history: [{ to: 'TRIAGE', at: '2026-12-02T10:00:00Z', actor: 'system', note: 'auto' }] }) });
    renderAt('/notifications', '/notifications', <Notifications />);
    expect(await screen.findByText(/moved to/)).toBeInTheDocument();
    expect(screen.getByText(/No in-app notification inbox/)).toBeInTheDocument();
  });

  it('settings: shows the identity and the capabilities of the role', async () => {
    mockApi('MANAGER', {});
    renderAt('/settings', '/settings', <Settings />);
    expect((await screen.findAllByText('Administrator')).length).toBeGreaterThan(0);
    expect(screen.getByText(/Assign staff roles/)).toBeInTheDocument();
  });
});

describe('dialog and toast primitives', () => {
  it('a dialog closes on Escape and traps nothing it should not', async () => {
    const onClose = vi.fn();
    render(<Modal title="Sure?" onClose={onClose}><button>OK</button></Modal>);
    expect(screen.getByRole('dialog', { name: 'Sure?' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('a toast appears and can be dismissed', async () => {
    function Button() { const t = useToast(); return <button onClick={() => t('Saved', 'good')}>save</button>; }
    render(<ToastProvider><Button /></ToastProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Saved')).toBeNull();
  });
});
