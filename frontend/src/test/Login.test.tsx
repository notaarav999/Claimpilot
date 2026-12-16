import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../api/auth';
import { App } from '../App';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('sign-in flow', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><AuthProvider><App /></AuthProvider></MemoryRouter>
      </QueryClientProvider>,
    );

  it('shows the sign-in form when there is no session', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('gets a token for the typed identity, loads who the user is, and shows role-appropriate navigation', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/idp/claimpilot/token') return json({ access_token: 'jwt-1' });
      if (url === '/v1/me') return json({ subject: 'customer@demo.example.test', role: 'CUSTOMER' });
      return json([], 200);
    });
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Policies' })).toBeInTheDocument();
    // a customer sees no staff screens
    expect(screen.queryByRole('link', { name: 'Claims queue' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(sessionStorage.getItem('claimpilot.token')).toBe('jwt-1');
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get('client_id')).toBe('customer@demo.example.test');
  });

  it('a manager gets the staff screens', async () => {
    sessionStorage.setItem('claimpilot.token', 'jwt-m');
    fetchMock.mockImplementation(async (url: string) => (url === '/v1/me' ? json({ subject: 'manager@demo.example.test', role: 'MANAGER' }) : json([])));
    mount();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Administration' })).toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Claims queue' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeInTheDocument();
  });

  it('drops an expired session and returns to sign-in', async () => {
    sessionStorage.setItem('claimpilot.token', 'expired');
    fetchMock.mockResolvedValue(json({ code: 'unauthenticated' }, 401));
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
    expect(sessionStorage.getItem('claimpilot.token')).toBeNull();
  });

  it('reports a failed sign-in instead of failing silently', async () => {
    fetchMock.mockResolvedValue(new Response('no', { status: 500 }));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not get a token/);
  });
});
