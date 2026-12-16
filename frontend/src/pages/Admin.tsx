import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client';
import type { Product, Refund, Role, RunView } from '../api/types';
import { dateTime, rupees } from '../format';
import { Card, Empty, ErrorBanner, Loading, PageHeader, Pager, StatusBadge } from '../components/ui';

const ROLES: Role[] = ['AGENT', 'ASSESSOR', 'MANAGER'];

function Staff() {
  const qc = useQueryClient();
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get<Record<string, Role>>('/v1/staff') });
  const [subject, setSubject] = useState('');
  const [role, setRole] = useState<Role>('ASSESSOR');
  const done = () => void qc.invalidateQueries({ queryKey: ['staff'] });
  const assign = useMutation({ mutationFn: () => api.put(`/v1/staff/${encodeURIComponent(subject)}`, { role }), onSuccess: () => { setSubject(''); done(); } });
  const remove = useMutation({ mutationFn: (s: string) => api.del(`/v1/staff/${encodeURIComponent(s)}`), onSuccess: done });
  return (
    <Card title="Staff roles">
      <ErrorBanner error={staff.error ?? assign.error ?? remove.error} />
      {staff.isLoading ? <Loading /> : (
        <table>
          <tbody>
            {Object.entries(staff.data ?? {}).map(([s, r]) => (
              <tr key={s}><td>{s}</td><td>{r}</td><td><button className="link" onClick={() => remove.mutate(s)}>Remove</button></td></tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); assign.mutate(); }}>
        <label>Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} required placeholder="person@example.com" /></label>
        <label>Role<select value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
        <button type="submit" disabled={assign.isPending}>Assign</button>
      </form>
      <p className="small muted">A role change takes effect on the person's next request (the cached role is evicted immediately).</p>
    </Card>
  );
}

function Products() {
  const q = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/v1/products') });
  return (
    <Card title="Products">
      <ErrorBanner error={q.error} />
      {q.isLoading ? <Loading /> : (
        <table>
          <thead><tr><th>Id</th><th>Name</th><th>Line</th><th>Latest version</th><th>Published</th></tr></thead>
          <tbody>{q.data?.map((p) => <tr key={p.productId}><td>{p.productId}</td><td>{p.name}</td><td>{p.line}</td><td>v{p.version}</td><td className="muted">{dateTime(p.createdAt)}</td></tr>)}</tbody>
        </table>
      )}
      <p className="small muted">Products are published, never edited: a change becomes the next version and existing policies keep theirs.</p>
    </Card>
  );
}

function Refunds() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['refunds', page], queryFn: () => api.list<Refund>('/v1/refunds', { page, size: 10 }) });
  const retry = useMutation({ mutationFn: (id: string) => api.post(`/v1/refunds/${id}/retry`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['refunds'] }) });
  return (
    <Card title="Refunds owed">
      <ErrorBanner error={q.error ?? retry.error} />
      {q.isLoading ? <Loading /> : q.data?.items.length ? (
        <>
          <table>
            <thead><tr><th>Created</th><th>Kind</th><th>Status</th><th className="num">Amount</th><th className="num">Attempts</th><th>Last error</th><th /></tr></thead>
            <tbody>
              {q.data.items.map((r) => (
                <tr key={r.id}>
                  <td>{dateTime(r.createdAt)}</td><td>{r.kind}</td><td><StatusBadge status={r.status ?? ''} /></td>
                  <td className="num">{rupees(r.amountMinor)}</td><td className="num">{r.attempts}</td><td className="small">{r.lastError}</td>
                  <td>{(r.status === 'FAILED' || r.status === 'MANUAL') && <button onClick={() => retry.mutate(r.id!)}>Retry</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={q.data.page} onChange={setPage} />
        </>
      ) : <Empty>Nothing owed.</Empty>}
    </Card>
  );
}

function Renewals() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const run = useMutation({ mutationFn: () => api.post<RunView>(`/v1/renewals/run?date=${date}`, {}) });
  const r = run.data;
  return (
    <Card title="Renewal batch">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
        <label>Business date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <button type="submit" disabled={run.isPending}>{run.isPending ? 'Running…' : 'Run renewals'}</button>
      </form>
      <ErrorBanner error={run.error} />
      {r && (
        <p>
          {r.replayed && <span className="badge info">Already ran for this date</span>} {r.status}: renewed <strong>{r.renewed}</strong>,
          payment due <strong>{r.paymentDue}</strong>, lapsed <strong>{r.lapsed}</strong>, reminders <strong>{r.reminders}</strong> in {r.durationMs} ms.
        </p>
      )}
      <p className="small muted">Running the same date twice is safe: the second call reports the first result instead of renewing again.</p>
    </Card>
  );
}

export function Admin() {
  return (
    <>
      <PageHeader title="Administration" subtitle="Staff roles, products, failed refunds and the renewal batch." />
      <div className="two"><Staff /><Products /></div>
      <Refunds />
      <Renewals />
    </>
  );
}
