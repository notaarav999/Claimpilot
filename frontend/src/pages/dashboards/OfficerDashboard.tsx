import { Link } from 'react-router-dom';
import { count, useClaimList, useClaimStatusCounts, useMonthlyClaims } from '../../api/hooks';
import { useQuery } from '@tanstack/react-query';
import { ChartCard } from '../../components/ChartCard';
import { Card, ErrorBanner, GapPanel, Loading, MetricCard, PageHeader, SegmentBar } from '../../components/ui';
import { ClaimRows, claimSegments } from './shared';

/** The claims officer's working view: what needs a person, in the order it should be looked at. */
export function OfficerDashboard() {
  const c = useClaimStatusCounts();
  const month = useMonthlyClaims(6);
  const high = useQuery({ queryKey: ['count', 'claims', 'fraud', 0.6], queryFn: () => count('/v1/claims', { minFraudScore: 0.6 }) });
  const review = useClaimList('ASSESSMENT', 6);
  const investigation = useClaimList('INVESTIGATION', 5);
  const payout = (c.byStatus.APPROVED ?? 0) + (c.byStatus.STP_APPROVED ?? 0);
  const ready = c.total === undefined ? '–' : payout;

  return (
    <>
      <PageHeader title="Claims workbench" subtitle="What needs a decision, highest fraud signal first." actions={<Link className="button" to="/officer">Open claims queue</Link>} />
      <ErrorBanner error={c.error ?? month.error} />
      <div className="metrics">
        <MetricCard icon="file" tone="warn" label="Awaiting documents" value={c.byStatus.FNOL ?? '–'} to="/officer?status=FNOL" hint="Reported, triage not run yet" />
        <MetricCard icon="inbox" tone="info" label="Pending review" value={c.byStatus.ASSESSMENT ?? '–'} to="/officer?status=ASSESSMENT" hint="Waiting for an assessment" />
        <MetricCard icon="alert" tone="warn" label="Under investigation" value={c.byStatus.INVESTIGATION ?? '–'} to="/officer?status=INVESTIGATION" hint="Flagged for a closer look" />
        <MetricCard icon="check" tone="good" label="Ready to pay out" value={ready} to="/officer?status=APPROVED" hint="Approved, not yet settled" />
        <MetricCard icon="alert" tone="bad" label="High fraud signal" value={high.data ?? '–'} to="/officer?minFraud=0.6&sort=fraudScore" hint="Score 0.6 or more; routes to a person" />
      </div>

      <div className="split">
        <div>
          <Card title="Needs your review" flush actions={<Link to="/officer?status=ASSESSMENT">Open queue</Link>}>
            <ClaimRows items={review.data?.items} loading={review.isLoading} showFraud empty="Nothing waiting for review" />
          </Card>
          <Card title="Under investigation" flush actions={<Link to="/officer?status=INVESTIGATION">Open queue</Link>}>
            <ClaimRows items={investigation.data?.items} loading={investigation.isLoading} showFraud empty="No investigations open" />
          </Card>
        </div>
        <div>
          <Card title="Processing pipeline">
            {c.loading ? <Loading /> : <SegmentBar segments={claimSegments(c.byStatus, '/officer')} empty="No claims in the system yet." />}
          </Card>
          <ChartCard title="Claims reported per month" kind="trend" data={month.data} name="Claims" height={200} note="Counted by reported date over the last six months." />
          <GapPanel title="Not shown (the API has no data for it)" items={[
            'My assigned claims: claims record who assessed them, but there is no assignment, and no per-officer filter.',
            'Time-to-decision statistics: the API exposes status history only per claim, not in aggregate.',
          ]} />
        </div>
      </div>
    </>
  );
}
