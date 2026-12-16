import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { BarCard } from '../pages/Analytics';
import { AdvisoryTag, ErrorBanner, Pager, StatusBadge } from '../components/ui';

describe('Pager', () => {
  it('moves between pages and disables the ends', async () => {
    const onChange = vi.fn();
    render(<Pager page={{ total: 41, page: 1, size: 15, totalPages: 3 }} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onChange).toHaveBeenCalledWith(2);
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
  });
  it('shows just a count when everything fits on one page', () => {
    render(<Pager page={{ total: 1, page: 1, size: 15, totalPages: 1 }} onChange={() => undefined} />);
    expect(screen.getByText('1 result')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('ErrorBanner', () => {
  it('shows the server message and the reference to quote', () => {
    render(<ErrorBanner error={new ApiError(409, 'not-open', 'claim is SETTLED', 'ref-123')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('claim is SETTLED');
    expect(screen.getByRole('alert')).toHaveTextContent('ref-123');
  });
  it('renders nothing without an error', () => {
    const { container } = render(<ErrorBanner error={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('badges', () => {
  it('colours by meaning and labels in words, never colour alone', () => {
    render(<><StatusBadge status="SETTLED" /><StatusBadge status="REJECTED" /></>);
    expect(screen.getByText('Settled')).toHaveClass('good');
    expect(screen.getByText('Rejected')).toHaveClass('bad');
  });
  it('marks model output as advisory', () => {
    render(<AdvisoryTag />);
    expect(screen.getByText(/AI-generated/)).toHaveAttribute('title', expect.stringMatching(/never approves/));
  });
});

describe('BarCard', () => {
  const data = [{ label: 'Settled', value: 7 }, { label: 'Rejected', value: 2 }];
  it('has an accessible description of the chart and a table view of the same numbers', async () => {
    render(<MemoryRouter><BarCard title="Claims by status" data={data} /></MemoryRouter>);
    expect(screen.getByRole('img', { name: /Settled 7, Rejected 2/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show table' }));
    expect(screen.getByRole('cell', { name: 'Settled' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '7' })).toBeInTheDocument();
  });
});
