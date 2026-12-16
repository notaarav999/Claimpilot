import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { isStaff, useAuth } from '../api/auth';
import { CLAIM_STATUSES, type Claim } from '../api/types';
import { dateTime, rupees, statusLabel, titleCase } from '../format';
import { Icon } from '../components/icons';
import { Card, EmptyState, ErrorState, PageHeader, Pager, SearchInput, SortTh, StatusBadge, TableSkeleton } from '../components/ui';

/** One list for everybody; the claims-officer queue is the same list with the staff-only columns and filters on. */
export function Claims({ queue = false }: { queue?: boolean }) {
  const { me } = useAuth();
  const staff = isStaff(me);
  const [sp, setSp] = useSearchParams();
  const number = sp.get('number') ?? '';
  const status = sp.get('status') ?? '';
  const minFraud = sp.get('minFraud') ?? '';
  const page = Number(sp.get('page') ?? 1);
  const sort = sp.get('sort') ?? (queue ? 'fraudScore' : 'reportedAt');
  const dir = sp.get('dir') ?? 'desc';

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const onSort = (field: string, d: 'asc' | 'desc') => {
    const n = new URLSearchParams(sp);
    n.set('sort', field); n.set('dir', d); n.delete('page');
    setSp(n, { replace: true });
  };

  const params = { status, number, page, size: 15, sort, dir, minFraudScore: staff && minFraud ? Number(minFraud) : undefined };
  const q = useQuery({ queryKey: ['claims', params], queryFn: () => api.list<Claim>('/v1/claims', params) });
  const filtered = !!(status || number || minFraud);
  const th = { sort, dir, onSort };

  return (
    <>
      <PageHeader
        title={queue ? 'Claims queue' : 'Claims'}
        subtitle={queue ? 'Every claim in the system, highest fraud signal first by default.' : 'Track your claims from report to settlement.'}
        actions={<Link className="button" to="/claims/new"><Icon name="plus" size={16} />Report a claim</Link>}
      />
      <Card flush>
        <div className="toolbar">
          <SearchInput label="Claim number" value={number} placeholder="CL-…" onChange={(v) => set('number', v)} />
          <label>Status
            <select value={status} onChange={(e) => set('status', e.target.value)}>
              <option value="">Any</option>
              {CLAIM_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
          </label>
          {staff && (
            <label>Min fraud score
              <input type="number" min={0} max={1} step={0.1} value={minFraud} onChange={(e) => set('minFraud', e.target.value)} style={{ width: 130 }} />
            </label>
          )}
          {filtered && <button className="secondary" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear filters</button>}
        </div>
        {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data?.items.length ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <SortTh label="Claim" field="number" {...th} />
                    <th>Category</th>
                    <th>Status</th>
                    <SortTh label="Amount" field="claimedMinor" className="num" {...th} />
                    {staff && <SortTh label="Fraud signal" field="fraudScore" className="num" {...th} />}
                    {staff && <th>Assessed by</th>}
                    <SortTh label="Submitted" field="reportedAt" {...th} />
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((c) => (
                    <tr key={c.id}>
                      <td><Link to={`/claims/${c.id}`}><strong>{c.number}</strong></Link></td>
                      <td>{titleCase(c.coverageCode ?? '')}</td>
                      <td><StatusBadge status={c.status ?? ''} /></td>
                      <td className="num">{rupees(c.claimedMinor)}</td>
                      {staff && <td className="num">{c.fraudScore == null ? '—' : c.fraudScore.toFixed(2)}</td>}
                      {staff && <td className="muted">{c.assessedBy ?? '—'}</td>}
                      <td className="muted nowrap">{dateTime(c.reportedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={q.data.page} onChange={(p) => set('page', String(p))} />
          </>
        ) : (
          <EmptyState icon="claim" title="No claims match."
            action={filtered ? undefined : <Link className="button" to="/claims/new">Report a claim</Link>}>
            {filtered ? 'Try a different status or clear the filters.' : 'Claims you report will appear here.'}
          </EmptyState>
        )}
      </Card>
    </>
  );
}
