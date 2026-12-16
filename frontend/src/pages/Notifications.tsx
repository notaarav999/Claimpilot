import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Claim } from '../api/types';
import { dateTime, titleCase } from '../format';
import { Card, EmptyState, ErrorState, GapPanel, PageHeader, StatusBadge, TableSkeleton } from '../components/ui';

/**
 * ClaimPilot sends notifications by email. There is no in-app notification feed in the API, so this page shows the real
 * recent claim activity (status changes) that those emails are about, and says plainly what it is.
 */
export function Notifications() {
  const q = useQuery({ queryKey: ['claims', 'activity'], queryFn: () => api.list<Claim>('/v1/claims', { size: 8, sort: 'reportedAt', dir: 'desc' }) });
  const details = useQuery({
    queryKey: ['claims', 'activity', 'detail', q.data?.items.map((c) => c.id)],
    enabled: !!q.data?.items.length,
    queryFn: () => Promise.all(q.data!.items.map((c) => api.get<Claim>(`/v1/claims/${c.id}`))),
  });
  const events = (details.data ?? [])
    .flatMap((c) => (c.history ?? []).map((h) => ({ claim: c, h })))
    .sort((a, b) => new Date(b.h.at ?? 0).getTime() - new Date(a.h.at ?? 0).getTime())
    .slice(0, 15);

  return (
    <>
      <PageHeader title="Notifications" subtitle="Recent activity on your claims." />
      <p className="note">Updates are delivered by email. This list is the claim activity behind those emails, read live from your claims.</p>
      <div className="split">
        <Card title="Recent claim activity">
          {q.isLoading || details.isLoading ? <TableSkeleton rows={5} /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : events.length ? (
            events.map(({ claim, h }, i) => (
              <div className="list-row" key={`${claim.id}-${i}`}>
                <div>
                  <Link to={`/claims/${claim.id}`}><strong>{claim.number}</strong></Link> moved to <StatusBadge status={h.to ?? ''} />
                  <span className="cell-sub">{titleCase(claim.coverageCode ?? '')} · {h.actor}{h.note ? ` · ${h.note}` : ''}</span>
                </div>
                <span className="muted small nowrap">{dateTime(h.at)}</span>
              </div>
            ))
          ) : <EmptyState icon="bell" title="Nothing new">Activity appears here as your claims progress.</EmptyState>}
        </Card>
        <GapPanel items={['No in-app notification inbox, unread counts or preferences: the API has no endpoint for them.', 'Emails can be viewed in the local mail catcher (Mailpit, port 8942) when running the demo stack.']} />
      </div>
    </>
  );
}
