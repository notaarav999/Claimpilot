import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logo } from '../components/Logo';
import { Expandable, MetricCard, SegmentBar, useCountUp } from '../components/ui';
import { mountApp, paged } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); sessionStorage.clear(); });

const base = { 'GET /v1/claims': () => paged([]), 'GET /v1/policies': () => paged([]), 'GET /v1/quotes': () => paged([]), 'GET /v1/products': () => [] };

describe('brand', () => {
  it('draws the logo mark and wordmark, hidden from assistive tech where decorative', () => {
    const { container } = render(<Logo />);
    expect(container.querySelector('svg.logo-mark')).toHaveAttribute('aria-hidden', 'true');
    expect(container.textContent).toBe('ClaimPilot');
  });
});

describe('command palette', () => {
  it('opens with Ctrl+K, filters pages by role, navigates with the keyboard and closes with Escape', async () => {
    mountApp('/', 'CUSTOMER', base);
    await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.keyboard('{Control>}k{/Control}');
    const box = await screen.findByRole('combobox', { name: 'Command' });
    expect(screen.queryByRole('option', { name: /Analytics/ })).not.toBeInTheDocument(); // customers never see staff pages
    await userEvent.type(box, 'polic');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toContain('Policies');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument());
    await userEvent.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command palette' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument());
  });

  it('turns a claim number into a claims search and offers staff pages to staff', async () => {
    const calls = mountApp('/', 'MANAGER', base);
    await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.keyboard('{Control>}k{/Control}');
    const box = await screen.findByRole('combobox', { name: 'Command' });
    await userEvent.type(box, 'Analytics');
    expect(screen.getByRole('option', { name: /^Analytics/ })).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'CL-0000007{Enter}');
    await waitFor(() => expect(calls.some((c) => c.url.includes('/v1/claims') && c.url.includes('number=CL-0000007'))).toBe(true));
  });
});

describe('visual components', () => {
  it('draws a donut with the total in the middle and the same accessible numbers and links as the bar', () => {
    render(
      <MemoryRouter>
        <SegmentBar variant="donut" centreLabel="Claims" segments={[
          { label: 'Settled', value: 3, tone: 'good', to: '/claims?status=SETTLED' }, { label: 'Rejected', value: 1, tone: 'bad' }, { label: 'Open', value: 0, tone: 'info' },
        ]} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('img', { name: 'Settled 3, Rejected 1, Open 0' })).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Settled/ })).toHaveAttribute('href', '/claims?status=SETTLED');
    expect(document.querySelectorAll('.donut path')).toHaveLength(2); // zero-value segments draw nothing
  });

  it('says so instead of drawing an empty donut', () => {
    render(<SegmentBar variant="donut" segments={[{ label: 'A', value: 0, tone: 'good' }]} empty="Nothing yet." />);
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
  });

  it('counts a number up to its real value when motion is allowed, and shows it at once when it is not', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 100) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    render(<MetricCard label="Open" value={42} />);
    expect(screen.getByText('0')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByText('42')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('never animates under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    function Probe() { return <span>{useCountUp(7)}</span>; }
    render(<Probe />);
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('keeps text values (rupee amounts) exactly as given', () => {
    render(<MetricCard label="Paid" value="₹1.2 L" tone="good" />);
    expect(screen.getByText('₹1.2 L')).toBeInTheDocument();
  });

  it('folds and unfolds an expandable section with the keyboard-friendly native control', async () => {
    render(<Expandable title="Audit history"><p>entry</p></Expandable>);
    const sum = screen.getByText('Audit history');
    expect(sum.closest('details')).not.toHaveAttribute('open');
    await userEvent.click(sum);
    expect(sum.closest('details')).toHaveAttribute('open');
  });
});
