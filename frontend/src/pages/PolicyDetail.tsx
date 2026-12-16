import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import { DEMO_PAYMENT_TOKEN } from '../api/demo';
import type { History, Payment, Policy } from '../api/types';
import { dateOnly, dateTime, daysUntil, rupees, titleCase, toLocalInput, toMinor } from '../format';
import { Icon } from '../components/icons';
import { Card, EmptyState, ErrorBanner, ErrorState, Loading, MetricCard, PageHeader, StatusBadge, TableSkeleton, useToast } from '../components/ui';
import { RenewalCell } from './Policies';

export function PolicyDetail() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const policy = useQuery({ queryKey: ['policy', id], queryFn: () => api.get<Policy>(`/v1/policies/${id}`) });
  const history = useQuery({ queryKey: ['policy', id, 'history'], queryFn: () => api.get<History>(`/v1/policies/${id}/history`) });
  const payments = useQuery({ queryKey: ['policy', id, 'payments'], queryFn: () => api.get<Payment[]>(`/v1/policies/${id}/payments`) });

  const [sum, setSum] = useState('');
  const [from, setFrom] = useState(() => toLocalInput(new Date(Date.now() + 86_400_000)));
  const key = useRef(newIdempotencyKey('endorse')); // one key per form fill: a double-click replays, not double-charges
  const endorse = useMutation({
    mutationFn: () =>
      api.post(`/v1/policies/${id}/endorsements`, {
        effectiveFrom: new Date(from).toISOString(),
        sumInsuredMinor: toMinor(sum),
        paymentToken: DEMO_PAYMENT_TOKEN,
      }, key.current),
    onSuccess: () => {
      key.current = newIdempotencyKey('endorse');
      setSum('');
      toast('Policy updated', 'good');
      void qc.invalidateQueries({ queryKey: ['policy', id] });
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); endorse.mutate(); };

  if (policy.isLoading) return <Loading what="Loading policy" />;
  if (policy.error) return <ErrorState error={policy.error} onRetry={() => void policy.refetch()} />;
  const p = policy.data!;
  const days = daysUntil(p.termEnd);

  return (
    <>
      <PageHeader title={p.number} badge={<StatusBadge status={p.status ?? ''} />}
        subtitle={<>{titleCase(p.productId ?? '')} · held by {p.holderName}</>}
        actions={<><Link className="button secondary" to="/policies">All policies</Link><Link className="button" to={`/claims/new?policy=${p.id}`}><Icon name="plus" size={16} />Report a claim</Link></>} />

      <div className="metrics">
        <MetricCard icon="shield" label="Sum insured" value={rupees(p.cover?.coverage?.inputs?.sumInsuredMinor)} hint={`Product ${p.productId} v${p.cover?.coverage?.productVersion}`} />
        <MetricCard icon="rupee" label="Annual premium" value={rupees(p.cover?.annualPremiumMinor)} />
        <MetricCard icon="clock" tone={days !== null && days <= 30 ? 'warn' : undefined} label="Term ends" value={dateOnly(p.termEnd)} hint={days === null ? undefined : days < 0 ? 'Ended' : `${days} day${days === 1 ? '' : 's'} left`} />
        <div className="metric"><div className="metric-top"><span>Renewal</span></div><div style={{ paddingTop: '.35rem' }}><RenewalCell p={p} /></div><div className="metric-hint">Term {dateOnly(p.termStart)} to {dateOnly(p.termEnd)}</div></div>
      </div>

      <div className="split">
        <div>
          <Card title="Coverage" flush>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Coverage</th><th className="num">Limit</th><th className="num">Deductible</th></tr></thead>
                <tbody>
                  {p.cover?.coverage?.coverages?.map((c) => (
                    <tr key={c.code}><td>{c.name}</td><td className="num">{rupees(c.limitMinor)}</td><td className="num">{rupees(c.deductibleMinor)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Version history" flush>
            {history.isLoading ? <TableSkeleton rows={3} /> : history.data?.versions?.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Valid from</th><th>Valid to</th><th>Recorded</th><th className="num">Sum insured</th><th className="num">Premium</th><th>Reason</th></tr></thead>
                  <tbody>
                    {history.data.versions.map((v, i) => (
                      <tr key={i}>
                        <td className="nowrap">{dateTime(v.validFrom)}</td>
                        <td className="nowrap">{v.validTo ? dateTime(v.validTo) : 'open'}</td>
                        <td className="muted nowrap">{dateTime(v.recordedFrom)}{v.recordedTo ? ` – ${dateTime(v.recordedTo)}` : ''}</td>
                        <td className="num">{rupees(v.coverage?.inputs?.sumInsuredMinor)}</td>
                        <td className="num">{rupees(v.annualPremiumMinor)}</td>
                        <td>{v.reason ? titleCase(v.reason) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState icon="clock" title="No history" />}
          </Card>

          <Card title="Payments" flush>
            {payments.isLoading ? <TableSkeleton rows={3} /> : payments.data?.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>When</th><th>Kind</th><th>Receipt</th><th className="num">Amount</th><th>Result</th></tr></thead>
                  <tbody>
                    {payments.data.map((x) => (
                      <tr key={x.id}>
                        <td className="nowrap">{dateTime(x.createdAt)}</td><td>{titleCase(x.kind ?? '')}</td><td className="mono">{x.receiptNo}</td>
                        <td className="num">{rupees(x.amountMinor)}</td>
                        <td>{x.succeeded ? <StatusBadge status="DONE" /> : <StatusBadge status="FAILED" />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState icon="rupee" title="No payments" />}
          </Card>
        </div>

        <Card title="Change the sum insured">
          <form onSubmit={submit} className="stack">
            <label>New sum insured (₹)
              <input value={sum} inputMode="decimal" onChange={(e) => setSum(e.target.value)} placeholder="800000" required />
            </label>
            <label>Effective from
              <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} required />
            </label>
            <p className="note">
              The change is recorded as a new version; earlier versions stay readable, so you can always see what cover
              applied on a given day and what we knew at the time. A higher sum charges the difference; a lower one refunds it.
            </p>
            <button type="submit" disabled={endorse.isPending || !sum}>{endorse.isPending ? 'Applying…' : 'Apply change'}</button>
            <ErrorBanner error={endorse.error} />
            {endorse.isSuccess && <div className="banner ok">Change applied.</div>}
          </form>
        </Card>
      </div>
    </>
  );
}
