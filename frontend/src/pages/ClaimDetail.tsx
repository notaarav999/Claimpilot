import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import { isStaff, useAuth } from '../api/auth';
import type { ApproveResult, Claim, ClaimStatus } from '../api/types';
import { actionsFor } from '../claimActions';
import { dateTime, rupees, titleCase, toMinor } from '../format';
import { AdvisoryCard } from '../components/AdvisoryCard';
import { Card, EmptyState, ErrorBanner, ErrorState, Loading, Modal, PageHeader, StatusBadge, useToast } from '../components/ui';

const STEPS = ['Reported', 'Triage', 'Assessment', 'Decision', 'Settled'];

/** Where a claim is on the usual path; a rejection ends the path at "Decision". */
export function stepFor(status: ClaimStatus | undefined): { current: number; failed: boolean } {
  switch (status) {
    case 'FNOL': return { current: 0, failed: false };
    case 'TRIAGE': return { current: 1, failed: false };
    case 'ASSESSMENT': case 'INVESTIGATION': return { current: 2, failed: false };
    case 'APPROVED': case 'STP_APPROVED': return { current: 3, failed: false };
    case 'REJECTED': return { current: 3, failed: true };
    case 'SETTLED': return { current: 5, failed: false };
    default: return { current: 0, failed: false };
  }
}

function Progress({ status }: { status: ClaimStatus | undefined }) {
  const { current, failed } = stepFor(status);
  return (
    <ol className="stepper" aria-label="Claim progress">
      {STEPS.map((s, i) => (
        <li key={s} className={failed && i === current ? 'failed' : i < current ? 'done' : i === current ? 'current' : undefined} aria-current={i === current ? 'step' : undefined}>
          <span>{failed && i === current ? 'Rejected' : s}</span>
        </li>
      ))}
    </ol>
  );
}

export function ClaimDetail() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const claim = useQuery({ queryKey: ['claim', id], queryFn: () => api.get<Claim>(`/v1/claims/${id}`) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['claim', id] }); void qc.invalidateQueries({ queryKey: ['claims'] }); };

  const [outcome, setOutcome] = useState<'APPROVE' | 'INVESTIGATE' | 'REJECT'>('APPROVE');
  const [assessed, setAssessed] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<'settle' | 'reject' | null>(null);
  const approveKey = useRef(newIdempotencyKey(`approve-${id}`));

  const done = (text: string) => () => { refresh(); toast(text, 'good'); setConfirm(null); };
  const triage = useMutation({ mutationFn: () => api.post<Claim>(`/v1/claims/${id}/triage`), onSuccess: done('Triage completed') });
  const assess = useMutation({
    mutationFn: () => api.post<Claim>(`/v1/claims/${id}/assess`, { outcome, note, assessedMinor: assessed ? toMinor(assessed) : undefined }),
    onSuccess: done('Assessment recorded'),
  });
  const approve = useMutation({
    mutationFn: () => api.post<ApproveResult>(`/v1/claims/${id}/approve`, {}, approveKey.current),
    onSuccess: done('Approval recorded'),
  });
  const settle = useMutation({ mutationFn: () => api.post<Claim>(`/v1/claims/${id}/settle`, {}), onSuccess: done('Payout settled') });

  if (claim.isLoading) return <Loading what="Loading claim" />;
  if (claim.error) return <ErrorState error={claim.error} onRetry={() => void claim.refetch()} />;
  const c = claim.data!;
  const act = actionsFor(c.status as never, me?.role);
  const staff = isStaff(me);
  const canAct = act.triage || act.assess || act.approve || act.settle;
  const history = [...(c.history ?? [])].reverse();

  return (
    <>
      <PageHeader title={c.number} badge={<StatusBadge status={c.status ?? ''} />}
        subtitle={<>{titleCase(c.coverageCode ?? '')} claim · <Link to={`/policies/${c.policyId}`}>view policy</Link></>}
        actions={<Link className="button secondary" to={staff ? '/officer' : '/claims'}>Back to claims</Link>} />
      <Card><Progress status={c.status as ClaimStatus} /></Card>

      <div className="split">
        <div>
          <Card title="Claim details">
            <div className="facts">
              <div><span>Loss date</span><strong>{dateTime(c.lossAt)}</strong></div>
              <div><span>Reported</span><strong>{dateTime(c.reportedAt)}</strong></div>
              <div><span>Assigned officer</span><strong>{c.assessedBy ?? 'Not yet assigned'}</strong></div>
            </div>
            {c.triageReasons && c.triageReasons.length > 0 && (
              <>
                <h3>Triage notes</h3>
                <ul>{c.triageReasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </>
            )}
          </Card>

          <Card title="Financial breakdown">
            <div className="breakdown">
              {[
                ['Claimed', c.claimedMinor],
                ['Assessed', c.assessedMinor],
                ['Approved', c.approvedMinor],
                ['Paid', c.settlement?.amountMinor],
              ].map(([label, v]) => (
                <div className="line" key={label as string}>
                  <span className="muted">{label as string}</span>
                  <strong className="num">{v == null ? '—' : rupees(v as number)}</strong>
                  <div className="meter" aria-hidden="true"><i style={{ width: `${v == null || !c.claimedMinor ? 0 : Math.min(100, Math.round(((v as number) / c.claimedMinor) * 100))}%` }} /></div>
                </div>
              ))}
            </div>
            {c.settlement && <p className="small muted" style={{ marginTop: '.6rem' }}>Paid {dateTime(c.settlement.at)}.</p>}
          </Card>

          <Card title="Documents" flush>
            {c.documents?.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>File</th><th>Type</th><th className="num">Size</th><th>Status</th></tr></thead>
                  <tbody>
                    {c.documents.map((d) => (
                      <tr key={d.id}>
                        <td>{d.fileName}</td><td className="muted">{d.contentType}</td>
                        <td className="num">{Math.ceil((d.sizeBytes ?? 0) / 1024)} KB</td>
                        <td>{d.uploaded ? <StatusBadge status="DONE" /> : <StatusBadge status="PENDING" />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState icon="file" title="No documents" />}
            <p className="small muted" style={{ padding: '.75rem 1.3rem 1rem', margin: 0 }}>{c.documentsRequired} required before triage.</p>
          </Card>

          <div className="two">
            <Card title="Timeline">
              <p className="small muted">Status history, newest first.</p>
              <ol className="timeline">
                {history.map((t, i) => (
                  <li key={i}>
                    <span className="dot" />
                    <strong>{titleCase(t.to ?? '')}</strong>
                    <span className="when">{dateTime(t.at)} · {t.actor}</span>
                    {t.note && <div className="small">{t.note}</div>}
                  </li>
                ))}
              </ol>
            </Card>
            <Card title="Approvals">
              {c.approvals?.length ? (
                <ul className="plain">{c.approvals.map((a, i) => <li key={i}>{a.approver} <span className="muted">({titleCase(a.authority ?? '')})</span></li>)}</ul>
              ) : <p className="muted">No approvals yet.</p>}
            </Card>
          </div>
        </div>

        <div>
          {staff && (
            <Card title="Fraud signal">
              <p>
                Score <strong>{c.fraudScore == null ? 'not computed' : c.fraudScore.toFixed(2)}</strong>
                {c.fraudReasons && c.fraudReasons.length > 0 && <>: {c.fraudReasons.join('; ')}</>}
              </p>
              <p className="small muted">A rule-based signal from linked claims (shared phone, account, device). It routes the claim to a person; it never rejects one.</p>
            </Card>
          )}

          {canAct && (
            <Card title="Officer actions">
              <div className="row" style={{ marginBottom: '.75rem' }}>
                {act.triage && <button onClick={() => triage.mutate()} disabled={triage.isPending}>Run triage</button>}
                {act.settle && <button onClick={() => setConfirm('settle')} disabled={settle.isPending}>Settle (pay out)</button>}
              </div>
              {act.assess && (
                <form className="stack" onSubmit={(e) => { e.preventDefault(); if (outcome === 'REJECT') setConfirm('reject'); else assess.mutate(); }}>
                  <label>Outcome
                    <select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
                      <option value="APPROVE">Approve</option><option value="INVESTIGATE">Investigate</option><option value="REJECT">Reject</option>
                    </select>
                  </label>
                  <label>Assessed amount (₹)
                    <input value={assessed} inputMode="decimal" onChange={(e) => setAssessed(e.target.value)} placeholder={String(Math.round((c.claimedMinor ?? 0) / 100))} />
                  </label>
                  <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
                  <button type="submit" disabled={assess.isPending}>Record assessment</button>
                </form>
              )}
              {act.approve && (
                <div style={{ marginTop: '1rem' }}>
                  <button onClick={() => approve.mutate()} disabled={approve.isPending}>Approve</button>
                  <p className="small muted" style={{ marginTop: '.5rem' }}>Large amounts need a more senior approver; the claim then waits for them.</p>
                </div>
              )}
              {approve.data?.decision && approve.data.decision !== 'APPROVED' && (
                <div className="banner info">{titleCase(approve.data.decision)}{approve.data.pendingAuthority ? `: needs ${titleCase(approve.data.pendingAuthority)}` : ''}</div>
              )}
              <ErrorBanner error={triage.error ?? assess.error ?? approve.error ?? settle.error} />
            </Card>
          )}

          {staff && <AdvisoryCard claimId={id} />}
        </div>
      </div>

      {confirm === 'settle' && (
        <Modal title="Pay out this claim?" onClose={() => setConfirm(null)}
          footer={<><button className="secondary" onClick={() => setConfirm(null)}>Cancel</button><button onClick={() => settle.mutate()} disabled={settle.isPending}>{settle.isPending ? 'Paying…' : 'Confirm payout'}</button></>}>
          <p>This pays {rupees(c.approvedMinor ?? c.claimedMinor)} to the claimant's payout destination. A claim is only ever paid once; repeating this is safe.</p>
          <ErrorBanner error={settle.error} />
        </Modal>
      )}
      {confirm === 'reject' && (
        <Modal title="Reject this claim?" onClose={() => setConfirm(null)}
          footer={<><button className="secondary" onClick={() => setConfirm(null)}>Cancel</button><button className="danger" onClick={() => assess.mutate()} disabled={assess.isPending}>Record rejection</button></>}>
          <p>The claim will be recorded as rejected with your note. This is a human decision and is logged against you.</p>
          <ErrorBanner error={assess.error} />
        </Modal>
      )}
    </>
  );
}
