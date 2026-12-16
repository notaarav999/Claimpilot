import { useQueries, useQuery } from '@tanstack/react-query';
import { api } from './client';
import { CLAIM_STATUSES, type Claim, type ClaimStatus, type Policy } from './types';

/** A count is the X-Total-Count header of a one-row page, so dashboards never download whole lists. */
export const count = (path: string, params: Record<string, unknown> = {}) =>
  api.list<unknown>(path, { ...params, size: 1 }).then((p) => p.page.total);

/** Claims per status. Every status is its own exact count query; React Query runs them in parallel and caches them. */
export function useClaimStatusCounts(extra: Record<string, unknown> = {}) {
  const qs = useQueries({
    queries: CLAIM_STATUSES.map((s) => ({ queryKey: ['count', 'claims', s, extra], queryFn: () => count('/v1/claims', { ...extra, status: s }) })),
  });
  const byStatus = Object.fromEntries(CLAIM_STATUSES.map((s, i) => [s, qs[i].data])) as Record<ClaimStatus, number | undefined>;
  const loading = qs.some((q) => q.isLoading);
  const error = qs.find((q) => q.error)?.error;
  const total = qs.every((q) => q.data !== undefined) ? qs.reduce((a, q) => a + (q.data ?? 0), 0) : undefined;
  return { byStatus, loading, error, total };
}

export interface Month { label: string; from: string; to: string }

/** The last `n` calendar months (UTC), oldest first, as [from, to) instants the API's reportedFrom/reportedTo accept. */
export function lastMonths(n: number, now = new Date()): Month[] {
  const out: Month[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1));
    out.push({ label: start.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' }) + (start.getUTCMonth() === 0 ? ` ${start.getUTCFullYear()}` : ''), from: start.toISOString(), to: end.toISOString() });
  }
  return out;
}

/** Claims reported in each of the last `n` months: real counts from the API's date filter, not an estimate. */
export function useMonthlyClaims(n = 6, extra: Record<string, unknown> = {}) {
  const months = lastMonths(n);
  const qs = useQueries({
    queries: months.map((m) => ({ queryKey: ['count', 'claims-month', m.from, extra], queryFn: () => count('/v1/claims', { ...extra, reportedFrom: m.from, reportedTo: m.to }) })),
  });
  return {
    data: months.map((m, i) => ({ label: m.label, value: qs[i].data ?? 0 })),
    loading: qs.some((q) => q.isLoading),
    error: qs.find((q) => q.error)?.error,
  };
}

/** Claims in the given status, most severe signal first: the working list for an officer. */
export function useClaimList(status: ClaimStatus, size = 6, sort = 'fraudScore') {
  return useQuery({
    queryKey: ['claims', 'list', status, size, sort],
    queryFn: () => api.list<Claim>('/v1/claims', { status, size, sort, dir: 'desc' }),
  });
}

/**
 * The policies LIST returns summaries without the cover block (coverages, sum insured, premium); only
 * GET /v1/policies/{id} has it. So a table that shows premiums reads each visible row's detail. The query key is the same
 * one the detail page uses, so opening a policy afterwards is instant.
 */
export function usePolicyDetails(ids: string[]) {
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ['policy', id], queryFn: () => api.get<Policy>(`/v1/policies/${id}`), staleTime: 30_000 })) });
  const byId = new Map<string, Policy | undefined>(ids.map((id, i) => [id, qs[i].data]));
  return { byId, loading: qs.some((q) => q.isLoading) };
}
