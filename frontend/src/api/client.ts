export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly correlationId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Paging metadata the API returns in headers, so list bodies stay plain arrays. */
export interface PageInfo { total: number; page: number; size: number; totalPages: number }
export interface Paged<T> { items: T[]; page: PageInfo }

type TokenSource = () => string | null;
let tokenSource: TokenSource = () => null;
let onUnauthorized: () => void = () => undefined;

export function configureClient(opts: { token: TokenSource; onUnauthorized?: () => void }) {
  tokenSource = opts.token;
  onUnauthorized = opts.onUnauthorized ?? (() => undefined);
}

export function newIdempotencyKey(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function toQuery(params?: Record<string, unknown>): string {
  if (!params) return '';
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

async function failure(res: Response): Promise<ApiError> {
  let body: { code?: string; detail?: string; title?: string; correlationId?: string } = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON (proxy error page, for example) */
  }
  return new ApiError(
    res.status,
    body.code ?? `http-${res.status}`,
    body.detail ?? body.title ?? res.statusText ?? 'request failed',
    body.correlationId ?? res.headers.get('X-Correlation-Id') ?? undefined,
  );
}

interface Options { params?: Record<string, unknown>; body?: unknown; idempotencyKey?: string }

async function send(method: string, path: string, opts: Options = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = tokenSource();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  const res = await fetch(path + toQuery(opts.params), {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  if (res.status === 401) onUnauthorized();
  if (!res.ok) throw await failure(res);
  return res;
}

async function json<T>(res: Response): Promise<T> {
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  get: async <T>(path: string, params?: Record<string, unknown>) => json<T>(await send('GET', path, { params })),
  post: async <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    json<T>(await send('POST', path, { body: body ?? {}, idempotencyKey })),
  put: async <T>(path: string, body: unknown) => json<T>(await send('PUT', path, { body })),
  del: async (path: string) => {
    await send('DELETE', path);
  },
  /** A list endpoint: the body is the page, the headers say how big the whole result is. */
  list: async <T>(path: string, params?: Record<string, unknown>): Promise<Paged<T>> => {
    const res = await send('GET', path, { params });
    const items = (await res.json()) as T[];
    const n = (h: string, fallback: number) => Number(res.headers.get(h) ?? fallback);
    return {
      items,
      page: {
        total: n('X-Total-Count', items.length),
        page: n('X-Page', 1),
        size: n('X-Page-Size', items.length),
        totalPages: n('X-Total-Pages', 1),
      },
    };
  },
};
