import { useQueries } from '@tanstack/react-query';
import { api } from '../api/client';
import { CLAIM_STATUSES } from '../api/types';
import { titleCase } from '../format';
import { ChartCard } from '../components/ChartCard';
import type { Datum } from '../components/charts';
import { ErrorBanner, MetricCard, PageHeader } from '../components/ui';

const POLICY_STATUSES = ['ACTIVE', 'GRACE', 'LAPSED', 'CANCELLED', 'EXPIRED'] as const;
const count = (path: string, params: Record<string, unknown>) => api.list<unknown>(path, { ...params, size: 1 }).then((p) => p.page.total);

export type { Datum } from '../components/charts';

/** A single-series bar chart with a table view: the table is the accessible form of the same numbers. */
export function BarCard({ title, data, note }: { title: string; data: Datum[]; note?: string }) {
  // Many categories read better as horizontal bars than as crowded labels along the bottom.
  return <ChartCard title={title} data={data} note={note} horizontal={data.length > 6} />;
}

export function Analytics() {
  const claimQs = useQueries({ queries: CLAIM_STATUSES.map((s) => ({ queryKey: ['an', 'claims', s], queryFn: () => count('/v1/claims', { status: s }) })) });
  const policyQs = useQueries({ queries: POLICY_STATUSES.map((s) => ({ queryKey: ['an', 'policies', s], queryFn: () => count('/v1/policies', { scope: 'all', status: s }) })) });
  const flagged = useQueries({ queries: [
    { queryKey: ['an', 'fraud', 0.3], queryFn: () => count('/v1/claims', { minFraudScore: 0.3 }) },
    { queryKey: ['an', 'fraud', 0.6], queryFn: () => count('/v1/claims', { minFraudScore: 0.6 }) },
  ] });
  const err = [...claimQs, ...policyQs, ...flagged].find((q) => q.error)?.error;

  const claims = CLAIM_STATUSES.map((s, i) => ({ label: titleCase(s), value: claimQs[i].data ?? 0 }));
  const policies = POLICY_STATUSES.map((s, i) => ({ label: titleCase(s), value: policyQs[i].data ?? 0 }));
  const totalClaims = claims.reduce((a, d) => a + d.value, 0);
  const stp = claims.find((d) => d.label === 'Stp approved')?.value ?? 0;
  const settled = claims.find((d) => d.label === 'Settled')?.value ?? 0;

  return (
    <>
      <PageHeader title="Analytics" subtitle="Exact counts read from the API's total-count header; nothing is sampled." />
      <ErrorBanner error={err} />
      <div className="stats">
        <MetricCard icon="claim" label="Claims in total" value={totalClaims} to="/officer" />
        <MetricCard icon="check" tone="good" label="Settled" value={settled} hint={totalClaims ? `${Math.round((settled / totalClaims) * 100)}% of all claims` : undefined} />
        <MetricCard icon="alert" tone="warn" label="Fraud signal ≥ 0.3" value={flagged[0].data ?? '…'} hint="routed to a person, never auto-rejected" />
        <MetricCard icon="alert" tone="bad" label="Fraud signal ≥ 0.6" value={flagged[1].data ?? '…'} hint="investigation threshold" />
        <MetricCard icon="clock" label="Awaiting payout (straight-through)" value={stp} />
      </div>
      <div className="two">
        <BarCard title="Claims by status" data={claims} note="Counts are read from the API's total-count header, so they are exact, not sampled." />
        <BarCard title="Policies by status" data={policies} />
      </div>
    </>
  );
}
