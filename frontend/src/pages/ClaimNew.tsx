import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import type { Claim, FnolResult, Policy } from '../api/types';
import { browserUploadUrl, validateFiles } from '../claimActions';
import { dateOnly, dateTime, rupees, titleCase, toLocalInput, toMinor } from '../format';
import { Icon } from '../components/icons';
import { Card, EmptyState, ErrorBanner, ErrorState, Loading, PageHeader, useToast } from '../components/ui';

type Upload = { documentId?: string; url?: string; headers?: Record<string, string[]> };

async function putFile(u: Upload, file: File) {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(u.headers ?? {})) {
    if (!['host', 'content-length'].includes(k.toLowerCase())) headers[k] = v[0];
  }
  const res = await fetch(browserUploadUrl(u.url ?? ''), { method: 'PUT', headers, body: file });
  if (!res.ok) throw new Error(`upload of ${file.name} failed (${res.status})`);
}

export const STEPS = ['Policy', 'Incident', 'Amount', 'Documents', 'Review', 'Submit'] as const;

export interface Draft { policyId: string; coverage: string; lossAt: string; description: string; amount: string; payout: string; phone: string; files: File[] }

/** Validation for one wizard step: returns field -> message, empty when the step is fine. Pure, so it is tested without a browser. */
export function validateStep(step: number, d: Draft, now = Date.now(), term?: { start?: string | null; end?: string | null }): Record<string, string> {
  const e: Record<string, string> = {};
  if (step === 0 && !d.policyId) e.policyId = 'Choose the policy this claim is for.';
  if (step === 1) {
    if (!d.coverage) e.coverage = 'Choose the coverage the claim falls under.';
    const t = new Date(d.lossAt).getTime();
    if (!d.lossAt || Number.isNaN(t)) e.lossAt = 'Enter when it happened.';
    else if (t > now) e.lossAt = 'The incident cannot be in the future.';
    else if (term?.start && t < new Date(term.start).getTime()) e.lossAt = `This policy's cover started on ${dateTime(term.start)}; the incident must be after that.`;
    else if (term?.end && t > new Date(term.end).getTime()) e.lossAt = `This policy's cover ended on ${dateTime(term.end)}.`;
    if (d.description.trim().length < 10) e.description = 'Describe what happened in at least a sentence (10 characters).';
  }
  if (step === 2) {
    try {
      if (toMinor(d.amount) <= 0) e.amount = 'The amount must be more than zero.';
    } catch (err) {
      e.amount = (err as Error).message;
    }
    if (!d.payout.trim()) e.payout = 'A payout destination is required.';
  }
  if (step === 3) {
    const f = validateFiles(d.files);
    if (f) e.files = f;
  }
  return e;
}

function Dropzone({ files, onChange, error }: { files: File[]; onChange: (f: File[]) => void; error?: string }) {
  const [over, setOver] = useState(false);
  const add = (list: FileList | null) => { if (list?.length) onChange([...files, ...Array.from(list)].slice(0, 10)); };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); };
  return (
    <div>
      <label className={`dropzone${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <Icon name="upload" size={28} />
        <div><strong>Drag files here</strong> or <span style={{ color: 'var(--blue-700)' }}>browse</span></div>
        <div className="hint">PDF, JPEG or PNG · up to 10 MB each · up to 10 files</div>
        <input type="file" multiple accept="application/pdf,image/jpeg,image/png" aria-label="Supporting documents" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </label>
      {files.length > 0 && (
        <ul className="file-list">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <Icon name="file" size={18} />
              <span className="grow">{f.name}</span>
              <span className="muted small">{Math.ceil(f.size / 1024)} KB</span>
              <button type="button" className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="field-error" role="alert" style={{ marginTop: '.5rem' }}>{error}</div>}
    </div>
  );
}

function Err({ id, text }: { id: string; text?: string }) {
  return text ? <span id={id} className="field-error" role="alert">{text}</span> : null;
}

export function ClaimNew() {
  const [sp] = useSearchParams();
  const toast = useToast();
  const policies = useQuery({
    queryKey: ['policies', 'active-for-claim'],
    queryFn: () => api.list<Policy>('/v1/policies', { status: 'ACTIVE', size: 100 }),
  });
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [d, setD] = useState<Draft>({
    policyId: sp.get('policy') ?? '', coverage: '', description: '', amount: '', phone: '', payout: 'tok_payout_demo', files: [],
    lossAt: '',
  });
  const [progress, setProgress] = useState('');
  const created = useRef<Claim | undefined>(undefined);
  const key = useRef(newIdempotencyKey('fnol')); // a retried submit must not create a second claim
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  const list = policies.data?.items ?? [];
  const chosenSummary = list.find((p) => p.id === (d.policyId || list[0]?.id));
  // The list has no cover block; coverages come from the policy's own record.
  const detail = useQuery({ queryKey: ['policy', chosenSummary?.id], enabled: !!chosenSummary?.id, queryFn: () => api.get<Policy>(`/v1/policies/${chosenSummary!.id}`) });
  const chosen = chosenSummary;
  const coverages = detail.data?.cover?.coverage?.coverages ?? [];
  const coverage = d.coverage || coverages[0]?.code || '';
  // Untouched, the incident time defaults to an hour ago, but never before the policy's cover started.
  const defaultLoss = toLocalInput(new Date(Math.min(Date.now(), Math.max(Date.now() - 3_600_000, chosen?.termStart ? new Date(chosen.termStart).getTime() + 60_000 : 0))));
  const draft = { ...d, policyId: chosen?.id ?? '', coverage, lossAt: d.lossAt || defaultLoss };

  const submit = useMutation({
    mutationFn: async () => {
      if (!chosen) throw new Error('choose a policy');
      setProgress('Registering the claim');
      const result = await api.post<FnolResult>('/v1/claims', {
        policyId: chosen.id, coverageCode: coverage, lossAt: new Date(draft.lossAt).toISOString(), claimedMinor: toMinor(d.amount),
        description: d.description, parties: d.phone ? [{ type: 'PHONE', value: d.phone }] : [], payoutToken: d.payout,
        documents: d.files.map((f) => ({ fileName: f.name, contentType: f.type, sizeBytes: f.size })),
      }, key.current);
      let claim: Claim | undefined = result.claim;
      created.current = claim;
      const uploads = (result.uploads ?? []) as Upload[];
      for (let i = 0; i < uploads.length; i++) {
        setProgress(`Uploading document ${i + 1} of ${uploads.length}`);
        await putFile(uploads[i], d.files[i]);
        claim = await api.post<Claim>(`/v1/claims/${result.claim?.id}/documents/${uploads[i].documentId}/uploaded`, {});
        created.current = claim;
      }
      return claim;
    },
    onSuccess: (c) => toast(`Claim ${c?.number} submitted`, 'good'),
    onSettled: () => setProgress(''),
  });

  const next = () => {
    const e = validateStep(step, draft, Date.now(), { start: chosen?.termStart, end: chosen?.termEnd });
    setErrors(e);
    if (Object.keys(e).length === 0) setStep(step + 1);
  };
  const back = () => { setErrors({}); setStep(Math.max(0, step - 1)); };

  if (policies.isLoading) return <Loading what="Loading your policies" />;
  if (policies.error) return <ErrorState error={policies.error} onRetry={() => void policies.refetch()} />;
  if (!list.length) {
    return (
      <>
        <PageHeader title="Report a claim" />
        <Card><EmptyState icon="shield" title="You need an active policy" action={<Link className="button" to="/quotes/new">Get a quote</Link>}>A claim is made against a policy that is in force.</EmptyState></Card>
      </>
    );
  }

  if (submit.isSuccess) {
    const c = submit.data;
    return (
      <div className="wizard">
        <PageHeader title="Report a claim" />
        <Card>
          <div className="success"><div className="ico"><Icon name="check" size={32} /></div>
            <h2 style={{ fontSize: '1.3rem' }}>Claim {c?.number} submitted</h2>
            <p className="muted">We have registered your claim for {rupees(c?.claimedMinor)}. You will be emailed as it moves forward.</p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <Link className="button" to={`/claims/${c?.id}`}>View claim</Link>
              <Link className="button secondary" to="/claims">All claims</Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const submitting = submit.isPending;
  const stepper = step === 4 && submitting ? 5 : step;
  return (
    <div className="wizard">
      <PageHeader title="Report a claim" subtitle="Five short steps. You can go back at any point before submitting." />
      <ol className="stepper" aria-label="Claim steps">
        {STEPS.map((s, i) => <li key={s} className={i < stepper ? 'done' : i === stepper ? 'current' : undefined} aria-current={i === stepper ? 'step' : undefined}><span>{s}</span></li>)}
      </ol>
      <Card>
        <form onSubmit={(e) => { e.preventDefault(); if (step < 4) next(); else submit.mutate(); }} noValidate>
          {step === 0 && (
            <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack">
              <legend style={{ fontWeight: 650, marginBottom: '.6rem' }}>Which policy is this claim for?</legend>
              {list.map((p) => (
                <label key={p.id} className="choice">
                  <input type="radio" name="policy" checked={chosen?.id === p.id} onChange={() => { set('policyId', p.id ?? ''); set('coverage', ''); }} />
                  <span><strong>{p.number} · {titleCase(p.productId ?? '')}</strong><span className="muted">Cover to {dateOnly(p.termEnd)}</span></span>
                </label>
              ))}
              <Err id="e-policy" text={errors.policyId} />
            </fieldset>
          )}
          {step === 1 && (
            <div className="stack">
              <div className="grid2">
                <label>Coverage
                  <select value={coverage} aria-invalid={!!errors.coverage} onChange={(e) => set('coverage', e.target.value)}>
                    {detail.isLoading && <option value="">Loading coverages…</option>}
                    {coverages.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                  <Err id="e-coverage" text={errors.coverage} />
                </label>
                <label>When did it happen?
                  <input type="datetime-local" value={draft.lossAt} min={chosen?.termStart ? toLocalInput(new Date(chosen.termStart)) : undefined} max={toLocalInput(new Date())} aria-invalid={!!errors.lossAt} onChange={(e) => set('lossAt', e.target.value)} required />
                  <span className="hint">Cover runs {dateOnly(chosen?.termStart)} to {dateOnly(chosen?.termEnd)}</span>
                  <Err id="e-loss" text={errors.lossAt} />
                </label>
              </div>
              <label>What happened?
                <textarea value={d.description} maxLength={2000} rows={5} aria-invalid={!!errors.description} onChange={(e) => set('description', e.target.value)} required />
                <span className="hint">{d.description.length}/2000 · describe the incident in your own words</span>
                <Err id="e-desc" text={errors.description} />
              </label>
            </div>
          )}
          {step === 2 && (
            <div className="stack">
              <div className="grid2">
                <label>Amount claimed (₹)
                  <input value={d.amount} inputMode="decimal" placeholder="12000" aria-invalid={!!errors.amount} onChange={(e) => set('amount', e.target.value)} required />
                  <Err id="e-amount" text={errors.amount} />
                </label>
                <label>Payout destination
                  <input value={d.payout} aria-invalid={!!errors.payout} onChange={(e) => set('payout', e.target.value)} required />
                  <span className="hint">A payment token. The demo uses a placeholder; a real deployment gets this from the payment provider.</span>
                  <Err id="e-payout" text={errors.payout} />
                </label>
              </div>
              <label>Contact phone (optional)
                <input value={d.phone} onChange={(e) => set('phone', e.target.value)} />
                <span className="hint">Used only to link related claims, and stored as a keyed hash, never as a number.</span>
              </label>
            </div>
          )}
          {step === 3 && (
            <div className="stack">
              <div>
                <strong>Supporting documents</strong>
                <p className="muted small" style={{ margin: '.2rem 0 .6rem' }}>Bills, reports or photos. The claim moves to review once all the required documents are uploaded.</p>
              </div>
              <Dropzone files={d.files} onChange={(f) => set('files', f)} error={errors.files} />
            </div>
          )}
          {step >= 4 && (
            <div className="review">
              <section><h3 style={{ marginTop: 0 }}>Policy</h3><dl><dt>Policy</dt><dd>{chosen?.number} · {titleCase(chosen?.productId ?? '')}</dd></dl></section>
              <section><h3 style={{ marginTop: 0 }}>Incident</h3>
                <dl><dt>Coverage</dt><dd>{titleCase(coverage)}</dd><dt>When</dt><dd>{dateTime(new Date(draft.lossAt).toISOString())}</dd><dt>Description</dt><dd>{d.description}</dd></dl></section>
              <section><h3 style={{ marginTop: 0 }}>Amount</h3><dl><dt>Claimed</dt><dd>{rupees((() => { try { return toMinor(d.amount); } catch { return undefined; } })())}</dd><dt>Payout destination</dt><dd className="mono">{d.payout}</dd></dl></section>
              <section><h3 style={{ marginTop: 0 }}>Documents</h3>{d.files.length ? <ul className="plain">{d.files.map((f, i) => <li key={i}>{f.name} <span className="muted small">({Math.ceil(f.size / 1024)} KB)</span></li>)}</ul> : <p className="muted">None attached. You can still add them from the claim page.</p>}</section>
              <ErrorBanner error={submit.error} />
              {submit.error && created.current && (
                <div className="banner warn">Your claim <Link to={`/claims/${created.current.id}`}>{created.current.number}</Link> was registered, but not every document uploaded. Open it to continue.</div>
              )}
            </div>
          )}
          <div className="wizard-foot">
            <button type="button" className="secondary" onClick={back} disabled={step === 0 || submitting}>Back</button>
            {step < 4
              ? <button type="submit">Continue</button>
              : <button type="submit" disabled={submitting}>{submitting ? `${progress || 'Submitting'}…` : 'Submit claim'}</button>}
          </div>
        </form>
      </Card>
    </div>
  );
}
