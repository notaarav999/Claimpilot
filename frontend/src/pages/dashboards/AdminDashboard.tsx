import { useQuery, useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { count, useClaimStatusCounts, useMonthlyClaims } from '../../api/hooks';
import type { Claim, Product } from '../../api/types';
import { compactRupees, rupees, titleCase } from '../../format';
import { ChartCard } from '../../components/ChartCard';
import { Card, ErrorBanner, GapPanel, Loading, MetricCard, PageHeader, SegmentBar } from '../../components/ui';
import { claimSegments } from './shared';

const POLICY_STATUSES = ['ACTIVE', 'GRACE', 'LAPSED', 'CANCELLED', 'EXPIRED'] as const;
const SETTLED_SAMPLE = 200;

export function AdminDashboard() {
  const claims = useClaimStatusCounts();
  const month = useMonthlyClaims(6);
  const policyQs = useQueries({ queries: POLICY_STATUSES.map((s) => ({ queryKey: ['an', 'policies', s], queryFn: () => count('/v1/policies', { scope: 'all', status: s }) })) });
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/v1/products') });
  const codes = Array.from(new Map((products.data ?? []).flatMap((p) => (p.coverages ?? []).map((c) => [c.code, c.name] as const))));
  const byCoverage = useQueries({ queries: codes.map(([code]) => ({ queryKey: ['count', 'claims', 'coverage', code], queryFn: () => count('/v1/claims', { coverageCode: code }) })) });
  const settled = useQuery({
    queryKey: ['claims', 'settled-sample'],
    queryFn: () => api.list<Claim>('/v1/claims', { status: 'SETTLED', size: SETTLED_SAMPLE, sort: 'reportedAt', dir: 'desc' }),
  });

  const paid = settled.data?.items.reduce((a, x) => a + (x.approvedMinor ?? 0), 0);
  const settledTotal = settled.data?.page.total ?? 0;
  const partial = settledTotal > SETTLED_SAMPLE;
  const activePolicies = policyQs[0].data;
  const last = month.data[month.data.length - 1]?.value ?? 0;
  const prev = month.data[month.data.length - 2]?.value ?? 0;
  const change = prev ? Math.round(((last - prev) / prev) * 100) : null;

  return (
    <>
      <PageHeader title="Operations overview" subtitle="Live counts from the API across all customers."
        actions={<><Link className="button secondary" to="/analytics">Fraud analytics</Link><Link className="button" to="/officer">Review claims</Link></>} />
      <ErrorBanner error={claims.error ?? month.error ?? settled.error ?? policyQs.find((q) => q.error)?.error} />
      <div className="metrics">
        <MetricCard icon="shield" label="Active policies" value={activePolicies ?? '–'} to="/policies" hint="In force, all customers" />
        <MetricCard icon="claim" tone="magenta" label="Total claims" value={claims.total ?? '–'} to="/officer" hint={change === null ? 'All time' : `${last} this month (${change >= 0 ? '+' : ''}${change}% vs last month)`} />
        <MetricCard icon="check" tone="good" label="Settled claims" value={claims.byStatus.SETTLED ?? '–'} to="/officer?status=SETTLED" hint={claims.total ? `${Math.round(((claims.byStatus.SETTLED ?? 0) / claims.total) * 100)}% of all claims` : undefined} />
        <MetricCard icon="rupee" tone="good" label="Settlement amount" value={paid === undefined ? '–' : compactRupees(paid)}
          hint={paid === undefined ? undefined : `${rupees(paid)} across ${partial ? `the latest ${SETTLED_SAMPLE} of ${settledTotal}` : settledTotal} settled claims`} />
      </div>

      <div className="two">
        <ChartCard title="Claims reported per month" kind="trend" data={month.data} name="Claims" note="Exact counts by reported date. This is the monthly processing trend." />
        <ChartCard title="Claims by category" horizontal data={codes.map(([code, name], i) => ({ label: name ?? titleCase(code ?? ''), value: byCoverage[i]?.data ?? 0 }))}
          note="Counted by coverage code across the published products." />
      </div>
      <div className="two">
        <Card title="Claims by status">
          {claims.loading ? <Loading /> : <SegmentBar variant="donut" centreLabel="Claims" segments={claimSegments(claims.byStatus, '/officer')} empty="No claims yet." />}
        </Card>
        <ChartCard title="Policies by status" data={POLICY_STATUSES.map((s, i) => ({ label: titleCase(s), value: policyQs[i].data ?? 0 }))} />
      </div>
      <GapPanel items={[
        'Total customers: there is no customer-count endpoint (customers exist only as policy holders).',
        'Employee workload: claims are not assigned to officers, so there is no per-officer count to show.',
        'Settlement amount by month: the claims filters cover reported and loss dates, not settlement date, so the settled total above is not broken down by month.',
      ]} />
    </>
  );
}
