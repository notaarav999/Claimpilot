import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { usePolicyDetails } from '../api/hooks';
import { isStaff, useAuth } from '../api/auth';
import type { Policy } from '../api/types';
import { dateOnly, daysUntil, rupees, titleCase } from '../format';
import { Icon } from '../components/icons';
import { Card, EmptyState, ErrorState, PageHeader, Pager, SearchInput, Skeleton, SortTh, StatusBadge, TableSkeleton } from '../components/ui';

/** Share of the term already used, 0-100, from the real term dates. */
function termUsed(p: Policy) {
  const a = p.termStart ? Date.parse(p.termStart) : NaN;
  const b = p.termEnd ? Date.parse(p.termEnd) : NaN;
  if (!(b > a)) return 0;
  return Math.max(0, Math.min(100, Math.round(((Date.now() - a) / (b - a)) * 100)));
}
const catClass = (id?: string) => (/motor|car|vehicle/i.test(id ?? '') ? 'cat-motor' : /home|property/i.test(id ?? '') ? 'cat-home' : /travel/i.test(id ?? '') ? 'cat-travel' : '');

const STATUSES = ['ACTIVE', 'GRACE', 'LAPSED', 'CANCELLED', 'EXPIRED'];

/** Renewal state in words: what a policyholder actually wants to know about the term end. */
export function RenewalCell({ p }: { p: Policy }) {
  const d = daysUntil(p.termEnd);
  if (p.status === 'GRACE') return <span className="badge warn">Payment due (grace)</span>;
  if (p.status !== 'ACTIVE' || d === null) return <span className="muted">—</span>;
  if (d < 0) return <span className="badge bad">Ended</span>;
  return <span className={`badge ${d <= 30 ? 'warn' : 'neutral'}`}>{d <= 30 ? `Renews in ${d} day${d === 1 ? '' : 's'}` : `Renews ${dateOnly(p.termEnd)}`}</span>;
}

export function Policies() {
  const { me } = useAuth();
  const [sp, setSp] = useSearchParams();
  const number = sp.get('number') ?? '';
  const status = sp.get('status') ?? '';
  const [page, setPage] = useState(1);
  const [all, setAll] = useState(false);
  const [view, setViewState] = useState<'cards' | 'table'>(() => (localStorage.getItem('claimpilot.policyView') === 'table' ? 'table' : 'cards'));
  const setView = (v: 'cards' | 'table') => { localStorage.setItem('claimpilot.policyView', v); setViewState(v); };
  const [sort, setSort] = useState('termEnd');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const params = { status, number, page, size: 15, sort, dir, scope: isStaff(me) && all ? 'all' : undefined };
  const q = useQuery({ queryKey: ['policies', params], queryFn: () => api.list<Policy>('/v1/policies', params) });
  const full = usePolicyDetails((q.data?.items ?? []).flatMap((p) => (p.id ? [p.id] : [])));
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    setSp(n, { replace: true });
    setPage(1);
  };
  const th = { sort, dir, onSort: (f: string, d: 'asc' | 'desc') => { setSort(f); setDir(d); setPage(1); } };

  return (
    <>
      <PageHeader title="Policies" subtitle="Your cover, premiums and renewal dates."
        actions={<Link className="button" to="/quotes/new"><Icon name="plus" size={16} />New quote</Link>} />
      <Card flush>
        <div className="toolbar">
          <SearchInput label="Policy number" value={number} placeholder="POL-…" onChange={(v) => set('number', v)} />
          <div>
            <div className="small muted" style={{ fontWeight: 550, marginBottom: '.3rem' }}>Status</div>
            <div className="chips" role="group" aria-label="Filter by status">
              <button className="chip" aria-pressed={!status} onClick={() => set('status', '')}>Any</button>
              {STATUSES.map((s) => <button key={s} className="chip" aria-pressed={status === s} onClick={() => set('status', status === s ? '' : s)}>{titleCase(s)}</button>)}
            </div>
          </div>
          <div className="view-toggle" role="group" aria-label="Layout">
            <button aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Cards</button>
            <button aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          </div>
          {isStaff(me) && (
            <label className="check"><input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); setPage(1); }} /> All customers</label>
          )}
        </div>
        {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data && q.data.items.length > 0 ? (
          <>
            {view === 'cards' ? (
              <div className="policy-grid">
                {q.data.items.map((p) => {
                  const cover = (p.id ? full.byId.get(p.id) : undefined)?.cover;
                  return (
                    <Link key={p.id} to={`/policies/${p.id}`} className={`policy-card ${catClass(p.productId)}`}>
                      <div className="pc-top">
                        <div><div className="pc-cat">{titleCase(p.productId ?? '')}</div><div className="pc-num">{p.number}</div>{isStaff(me) && all && <span className="cell-sub">{p.holderName}</span>}</div>
                        <StatusBadge status={p.status ?? ''} />
                      </div>
                      <div className="pc-cover"><small>Coverage amount</small>{cover ? rupees(cover.coverage?.inputs?.sumInsuredMinor) : <Skeleton h={26} w={140} />}</div>
                      <div>
                        <div className="renew-bar" role="img" aria-label={`${termUsed(p)}% of the term used`}><i style={{ width: `${termUsed(p)}%` }} /></div>
                        <div className="row" style={{ justifyContent: 'space-between', marginTop: '.4rem' }}><span className="small muted">Term used {termUsed(p)}%</span><RenewalCell p={p} /></div>
                      </div>
                      <div className="pc-meta">
                        <div><span>Annual premium</span><strong>{cover ? rupees(cover.annualPremiumMinor) : '…'}</strong></div>
                        <div><span>Expires</span><strong>{dateOnly(p.termEnd)}</strong></div>
                        <div><span>Coverages</span><strong>{cover ? (cover.coverage?.coverages?.length ?? 0) : '…'}</strong></div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Policy</th><th>Cover</th>
                    <th className="num">Sum insured</th>
                    <th className="num">Annual premium</th>
                    <SortTh label="Term ends" field="termEnd" {...th} />
                    <th>Renewal</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((p) => {
                    const cover = (p.id ? full.byId.get(p.id) : undefined)?.cover;
                    return (
                    <tr key={p.id}>
                      <td><Link to={`/policies/${p.id}`}><strong>{p.number}</strong></Link>{isStaff(me) && all && <span className="cell-sub">{p.holderName}</span>}</td>
                      <td>{titleCase(p.productId ?? '')}{cover && <span className="cell-sub">{cover.coverage?.coverages?.length ?? 0} coverages</span>}</td>
                      <td className="num">{cover ? rupees(cover.coverage?.inputs?.sumInsuredMinor) : <Skeleton h={14} w={80} />}</td>
                      <td className="num">{cover ? rupees(cover.annualPremiumMinor) : <Skeleton h={14} w={80} />}</td>
                      <td className="nowrap">{dateOnly(p.termEnd)}</td>
                      <td><RenewalCell p={p} /></td>
                      <td><StatusBadge status={p.status ?? ''} /></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
            <Pager page={q.data.page} onChange={setPage} />
          </>
        ) : (
          <EmptyState icon="shield" title="No policies match" action={<Link className="button" to="/quotes/new">Get a quote</Link>}>
            {status || number ? 'Try clearing the filters.' : 'Get a quote to buy your first policy.'}
          </EmptyState>
        )}
      </Card>
    </>
  );
}
