import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, configureClient, newIdempotencyKey } from '../api/client';

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

describe('api client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    configureClient({ token: () => 'tkn' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the bearer token, JSON body and idempotency key', async () => {
    fetchMock.mockResolvedValue(respond(201, { id: 'q1' }));
    await api.post('/v1/quotes', { a: 1 }, 'k-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/v1/quotes');
    expect(init.headers.Authorization).toBe('Bearer tkn');
    expect(init.headers['Idempotency-Key']).toBe('k-1');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"a":1}');
  });

  it('builds a query string and skips empty values', async () => {
    fetchMock.mockResolvedValue(respond(200, []));
    await api.get('/v1/claims', { status: 'SETTLED', number: '', page: 2, x: undefined });
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/claims?status=SETTLED&page=2');
  });

  it('reads paging metadata from headers and keeps the body an array', async () => {
    fetchMock.mockResolvedValue(respond(200, [{ id: 1 }], { 'X-Total-Count': '41', 'X-Page': '2', 'X-Page-Size': '15', 'X-Total-Pages': '3' }));
    const r = await api.list('/v1/claims', { page: 2 });
    expect(r.items).toEqual([{ id: 1 }]);
    expect(r.page).toEqual({ total: 41, page: 2, size: 15, totalPages: 3 });
  });

  it('turns a problem+json response into an ApiError with its code and correlation id', async () => {
    fetchMock.mockResolvedValue(respond(409, { code: 'not-open', detail: 'claim is SETTLED', correlationId: 'abc' }));
    const err = await api.post('/v1/claims/1/approve').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'not-open', message: 'claim is SETTLED', correlationId: 'abc' });
  });

  it('survives a non-JSON error body (a proxy error page)', async () => {
    fetchMock.mockResolvedValue(new Response('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway' }));
    await expect(api.get('/v1/me')).rejects.toMatchObject({ status: 502, code: 'http-502' });
  });

  it('signs the user out on 401', async () => {
    const out = vi.fn();
    configureClient({ token: () => 'old', onUnauthorized: out });
    fetchMock.mockResolvedValue(respond(401, { code: 'unauthenticated' }));
    await expect(api.get('/v1/me')).rejects.toBeInstanceOf(ApiError);
    expect(out).toHaveBeenCalledOnce();
  });

  it('handles 204 and delete', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(api.del('/v1/staff/x')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  it('idempotency keys are unique and carry their prefix', () => {
    const a = newIdempotencyKey('bind');
    expect(a).toMatch(/^bind-/);
    expect(newIdempotencyKey('bind')).not.toBe(a);
  });
});
