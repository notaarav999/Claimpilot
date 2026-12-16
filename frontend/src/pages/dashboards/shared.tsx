import { Link } from 'react-router-dom';
import { CLAIM_STATUSES, type Claim, type ClaimStatus } from '../../api/types';
import { dateOnly, rupees, statusLabel, titleCase } from '../../format';
import { EmptyState, StatusBadge, TableSkeleton, type Segment } from '../../components/ui';

const STATUS_TONE: Record<ClaimStatus, Segment['tone']> = {
  FNOL: 'neutral', TRIAGE: 'info', ASSESSMENT: 'info', INVESTIGATION: 'warn', STP_APPROVED: 'good', APPROVED: 'good', SETTLED: 'good', REJECTED: 'bad',
};

/** One segment per claim status, each linking to the list filtered the same way. */
export function claimSegments(by: Record<ClaimStatus, number | undefined>, base = '/claims'): Segment[] {
  return CLAIM_STATUSES.map((s) => ({ label: statusLabel(s), value: by[s] ?? 0, tone: STATUS_TONE[s], to: `${base}?status=${s}` }));
}

/** A compact claims table used on every dashboard. Fraud signal is staff-only, so it is opt-in. */
export function ClaimRows({ items, loading, showFraud, empty }: { items?: Claim[]; loading: boolean; showFraud?: boolean; empty: string }) {
  if (loading) return <TableSkeleton rows={4} />;
  if (!items?.length) return <EmptyState icon="inbox" title={empty} />;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Claim</th><th>Status</th><th className="num">Claimed</th>{showFraud && <th className="num">Fraud signal</th>}<th>Reported</th></tr></thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id}>
              <td><Link to={`/claims/${c.id}`}><strong>{c.number}</strong></Link><span className="cell-sub">{titleCase(c.coverageCode ?? '')}</span></td>
              <td><StatusBadge status={c.status ?? ''} /></td>
              <td className="num">{rupees(c.claimedMinor)}</td>
              {showFraud && <td className="num">{c.fraudScore == null ? '—' : c.fraudScore.toFixed(2)}</td>}
              <td className="muted nowrap">{dateOnly(c.reportedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
