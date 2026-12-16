import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Claim } from '../api/types';
import { dateTime } from '../format';
import { Card, EmptyState, ErrorState, PageHeader, Pager, StatusBadge, TableSkeleton } from '../components/ui';

/**
 * Claim documents across the claims you can see. The API has no "list all documents" endpoint, so this reads one page of
 * claims and then each claim's own document list. There is also no download endpoint, so files are listed, not opened.
 */
export function Documents() {
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['claims', 'documents', page], queryFn: () => api.list<Claim>('/v1/claims', { page, size: 10, sort: 'reportedAt', dir: 'desc' }) });
  const details = useQueries({
    queries: (list.data?.items ?? []).map((c) => ({ queryKey: ['claim', c.id], queryFn: () => api.get<Claim>(`/v1/claims/${c.id}`) })),
  });
  const rows = details.flatMap((q) => (q.data?.documents ?? []).map((d) => ({ claim: q.data!, doc: d })));
  const loading = list.isLoading || details.some((q) => q.isLoading);

  return (
    <>
      <PageHeader title="Documents" subtitle="Files attached to your claims, newest claim first." />
      <p className="note">Documents are stored securely against each claim. The service accepts uploads but offers no download link yet, so this page shows what has been received.</p>
      <Card flush>
        {loading ? <TableSkeleton /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : rows.length ? (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>File</th><th>Claim</th><th>Type</th><th className="num">Size</th><th>Received</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map(({ claim, doc }) => (
                    <tr key={doc.id}>
                      <td><strong>{doc.fileName}</strong></td>
                      <td><Link to={`/claims/${claim.id}`}>{claim.number}</Link></td>
                      <td className="muted">{doc.contentType}</td>
                      <td className="num">{Math.ceil((doc.sizeBytes ?? 0) / 1024)} KB</td>
                      <td className="muted nowrap">{doc.uploaded ? dateTime(claim.reportedAt) : '—'}</td>
                      <td>{doc.uploaded ? <StatusBadge status="DONE" /> : <StatusBadge status="PENDING" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data && <Pager page={list.data.page} onChange={setPage} />}
          </>
        ) : (
          <EmptyState icon="folder" title="No documents yet" action={<Link className="button" to="/claims/new">Report a claim</Link>}>Documents you attach when reporting a claim appear here.</EmptyState>
        )}
      </Card>
    </>
  );
}
