import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { AuthProvider } from '../api/auth';
import type { Role } from '../api/types';
import { App } from '../App';
import { ToastProvider } from '../components/ui';

export type Handler = (url: string, init: RequestInit & { headers: Record<string, string> }) => Response | Promise<Response> | unknown;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

/** Routes fetch by "METHOD /path" (query string ignored) to a handler; anything unrouted fails the test loudly. */
export function mockApi(role: Role, routes: Record<string, Handler>) {
  sessionStorage.setItem('claimpilot.token', 'test-token');
  const calls: { key: string; url: string; init: RequestInit & { headers: Record<string, string> } }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { headers: Record<string, string> } = { headers: {} }) => {
    const path = url.split('?')[0];
    const key = `${init.method ?? 'GET'} ${path}`;
    calls.push({ key, url, init });
    if (key === 'GET /v1/me') return json({ subject: `${role.toLowerCase()}@test`, role });
    const h = routes[key];
    if (!h) throw new Error(`unrouted request: ${key}`);
    const r = await h(url, init);
    return r instanceof Response ? r : json(r);
  }));
  return calls;
}

export function renderAt(path: string, routePattern: string, ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <Routes><Route path={routePattern} element={ui} /></Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export const paged = (items: unknown[], total = items.length, page = 1, size = 15) =>
  json(items, 200, { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(size), 'X-Total-Pages': String(Math.max(1, Math.ceil(total / size))) });

/** The whole application at a path, with fetch routed by the test; the harness answers /v1/me for the given role. */
export function mountApp(path: string, role: Role, routes: Record<string, Handler>) {
  const calls = mockApi(role, routes);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider><ToastProvider><App /></ToastProvider></AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}
