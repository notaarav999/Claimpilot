import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '../../api/auth';
import { api } from '../../api/client';
import { count, useClaimStatusCounts, useMonthlyClaims } from '../../api/hooks';
import type { Claim, Policy } from '../../api/types';
import { dateOnly, daysUntil, displayName, titleCase } from '../../format';
import { Icon } from '../../components/icons';
import { ChartCard } from '../../components/ChartCard';
import { Card, EmptyState, ErrorBanner, ErrorState, MetricCard, Loading, SegmentBar } from '../../components/ui';
import { ClaimRows, claimSegments } from './shared';

function renewalBadge(p: Policy) {
  const d = daysUntil(p.termEnd);
  if (p.status === 'GRACE') return <span className="badge warn">In grace period</span>;
  if (d === null) return null;
  if (d < 0) return <span className="badge bad">Ended</span>;
  return <span className={`badge ${d <= 30 ? 'warn' : 'info'}`}>{d === 0 ? 'Ends today' : `Renews in ${d} day${d === 1 ? '' : 's'}`}</span>;
}

export function CustomerDashboard() {
  const { me } = useAuth();
  const active = useQuery({ queryKey: ['count', 'policies', 'ACTIVE'], queryFn: () => count('/v1/policies', { status: 'ACTIVE' }) });
  const quotes = useQuery({ queryKey: ['count', 'quotes', 'QUOTED'], queryFn: () => count('/v1/quotes', { status: 'QUOTED' }) });
  const claims = useClaimStatusCounts();
  const recent = useQuery({ queryKey: ['claims', 'recent'], queryFn: () => api.list<Claim>('/v1/claims', { size: 5, sort: 'reportedAt', dir: 'desc' }) });
  const renewals = useQuery({ queryKey: ['policies', 'renewing'], queryFn: () => api.list<Policy>('/v1/policies', { status: 'ACTIVE', sort: 'termEnd', dir: 'asc', size: 5 }) });

  const month = useMonthlyClaims(6);
  const open = claims.total === undefined ? undefined : claims.total - (claims.byStatus.SETTLED ?? 0) - (claims.byStatus.REJECTED ?? 0);

  return (
    <>
      <div className="hero">
        <div>
          <div className="eyebrow">Your cover at a glance</div>
          <h1>Welcome back, {displayName(me?.subject)}</h1>
          <p>Here is where your policies and claims stand today.</p>
        </div>
        <div className="row">
          <Link className="button" to="/claims/new"><Icon name="plus" size={16} />Report a claim</Link>
          <Link className="button secondary" to="/quotes/new">Get a quote</Link>
        </div>
      </div>

      <div className="metrics">
        <MetricCard icon="shield" label="Active policies" value={active.data ?? '–'} to="/policies" hint="Currently in force" />
        <MetricCard icon="quote" tone="info" label="Open quotes" value={quotes.data ?? '–'} to="/quotes" hint="Priced and not yet bought" />
        <MetricCard icon="claim" tone="magenta" label="Total claims" value={claims.total ?? '–'} to="/claims" hint="All time" />
        <MetricCard icon="clock" tone="warn" label="Claims in progress" value={open ?? '–'} to="/claims" hint="Not yet settled or rejected" />
      </div>
      <ErrorBanner error={active.error ?? quotes.error ?? claims.error} />

      <div className="split">
        <div>
          <Card title="Claims by status">
            {claims.loading ? <Loading /> : <SegmentBar variant="donut" centreLabel="Claims" segments={claimSegments(claims.byStatus)} empty="You have not reported any claims." />}
          </Card>
          <ChartCard title="Claims reported per month" kind="trend" data={month.data} name="Claims" height={190} note="Your claims by reported date, last six months." />
          <Card title="Recent claims" flush actions={<Link to="/claims">View all</Link>}>
            {recent.error ? <ErrorState error={recent.error} onRetry={() => void recent.refetch()} /> : (
              <ClaimRows items={recent.data?.items} loading={recent.isLoading} empty="No claims yet" />
            )}
          </Card>
        </div>
        <div>
          <Card title="Upcoming renewals" actions={<Link to="/policies">All policies</Link>}>
            {renewals.isLoading ? <Loading /> : renewals.error ? <ErrorBanner error={renewals.error} /> : renewals.data?.items.length ? (
              renewals.data.items.map((p) => (
                <div className="list-row" key={p.id}>
                  <div>
                    <Link to={`/policies/${p.id}`}><strong>{p.number}</strong></Link>
                    <span className="cell-sub">{titleCase(p.productId ?? '')} · ends {dateOnly(p.termEnd)}</span>
                  </div>
                  {renewalBadge(p)}
                </div>
              ))
            ) : (
              <EmptyState icon="shield" title="No active policies" action={<Link className="button" to="/quotes/new">Get a quote</Link>}>Buy a policy to see its renewal date here.</EmptyState>
            )}
          </Card>
          <Card title="Quick actions">
            <div className="quick">
              <Link to="/claims/new"><span className="ico"><Icon name="plus" size={16} /></span>Report a claim</Link>
              <Link to="/quotes/new"><span className="ico"><Icon name="quote" size={16} /></span>Get a new quote</Link>
              <Link to="/policies"><span className="ico"><Icon name="shield" size={16} /></span>Review my policies</Link>
              <Link to="/documents"><span className="ico"><Icon name="folder" size={16} /></span>My claim documents</Link>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
