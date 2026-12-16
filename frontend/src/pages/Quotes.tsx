import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/client';
import { DEMO_PAYMENT_TOKEN } from '../api/demo';
import { useAuth } from '../api/auth';
import type { BindResult, Product, Quote } from '../api/types';
import { dateTime, rupees, titleCase } from '../format';
import { quoteFields, toRatingInput, type QuoteFormState } from '../quoteForm';
import { Card, Empty, ErrorBanner, Expandable, Loading, PageHeader, Pager, StatusBadge } from '../components/ui';

export function Quotes() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['quotes', page],
    queryFn: () => api.list<Quote>('/v1/quotes', { page, size: 15, sort: 'createdAt', dir: 'desc' }),
  });
  return (
    <>
      <PageHeader title="Quotes" subtitle="Priced offers you can still buy." actions={<Link className="button" to="/quotes/new">New quote</Link>} />
      <Card>
        <ErrorBanner error={q.error} />
        {q.isLoading ? <Loading /> : q.data?.items.length ? (
          <>
            <table>
              <thead><tr><th>Created</th><th>Product</th><th>Status</th><th className="num">Total premium</th><th>Valid until</th></tr></thead>
              <tbody>
                {q.data.items.map((x) => (
                  <tr key={x.id}>
                    <td><Link to={`/quotes/${x.id}`}>{dateTime(x.createdAt)}</Link></td>
                    <td>{x.productId}</td>
                    <td><StatusBadge status={x.status ?? ''} /></td>
                    <td className="num">{rupees(x.premium?.totalMinor)}</td>
                    <td className="muted">{dateTime(x.expiresAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={q.data.page} onChange={setPage} />
          </>
        ) : <Empty>No quotes yet.</Empty>}
      </Card>
    </>
  );
}

export function NewQuote() {
  const { me } = useAuth();
  const nav = useNavigate();
  const products = useQuery({ queryKey: ['products'], queryFn: () => api.get<Product[]>('/v1/products') });
  const [productId, setProductId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(me?.subject.includes('@') ? me.subject : '');
  const [form, setForm] = useState<QuoteFormState>({ sumInsured: '500000', numeric: {}, categorical: {}, riders: [] });
  const [formError, setFormError] = useState<string | null>(null);

  const product = products.data?.find((p) => p.productId === (productId || products.data?.[0]?.productId));
  const fields = product ? quoteFields(product) : null;

  const create = useMutation({
    mutationFn: () => {
      if (!product) throw new Error('choose a product');
      return api.post<Quote>('/v1/quotes', { productId: product.productId, holderName: name, holderEmail: email, inputs: toRatingInput(form) });
    },
    onSuccess: (quote) => nav(`/quotes/${quote.id}`),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      toRatingInput(form);
    } catch (err) {
      setFormError((err as Error).message);
      return;
    }
    create.mutate();
  };

  const setNum = (k: string, v: string) => setForm((f) => ({ ...f, numeric: { ...f.numeric, [k]: v } }));
  const setCat = (k: string, v: string) => setForm((f) => ({ ...f, categorical: { ...f.categorical, [k]: v } }));
  const toggleRider = (code: string) =>
    setForm((f) => ({ ...f, riders: f.riders.includes(code) ? f.riders.filter((r) => r !== code) : [...f.riders, code] }));

  return (
    <>
      <PageHeader title="New quote" subtitle="Price a policy; nothing is charged until you buy. The premium is calculated by the server from the rating rules, then shown here step by step." />
      <Card>
        <ErrorBanner error={products.error} />
        {products.isLoading ? <Loading what="Loading products" /> : (
          <form onSubmit={submit} className="stack">
            <label>Product
              <select value={product?.productId ?? ''} onChange={(e) => { setProductId(e.target.value); setForm((f) => ({ ...f, numeric: {}, categorical: {}, riders: [] })); }}>
                {products.data?.map((p) => <option key={p.productId} value={p.productId}>{p.name} ({p.productId})</option>)}
              </select>
            </label>
            <div className="grid2">
              <label>Policy holder name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
              <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            </div>
            <label>Sum insured (₹)
              <input value={form.sumInsured} inputMode="decimal" onChange={(e) => setForm({ ...form, sumInsured: e.target.value })} required />
            </label>
            {fields && (
              <>
                <div className="grid2">
                  {fields.numeric.map((n) => (
                    <label key={n}>{titleCase(n)}
                      <input type="number" value={form.numeric[n] ?? ''} onChange={(e) => setNum(n, e.target.value)} required />
                    </label>
                  ))}
                  {fields.categorical.map((c) => (
                    <label key={c.name}>{titleCase(c.name)}
                      <select value={form.categorical[c.name] ?? ''} onChange={(e) => setCat(c.name, e.target.value)} required>
                        <option value="" disabled>Choose…</option>
                        {c.options.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                {fields.riders.length > 0 && (
                  <fieldset>
                    <legend>Optional riders</legend>
                    {fields.riders.map((r) => (
                      <label key={r.code} className="check">
                        <input type="checkbox" checked={form.riders.includes(r.code)} onChange={() => toggleRider(r.code)} />
                        {r.name} <span className="muted">(+{r.loadingPct}%)</span>
                      </label>
                    ))}
                  </fieldset>
                )}
              </>
            )}
            {formError && <div className="banner error" role="alert">{formError}</div>}
            <ErrorBanner error={create.error} />
            <button type="submit" disabled={create.isPending || !product}>{create.isPending ? 'Pricing…' : 'Get quote'}</button>
          </form>
        )}
      </Card>
    </>
  );
}

export function QuoteDetail() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const quote = useQuery({ queryKey: ['quote', id], queryFn: () => api.get<Quote>(`/v1/quotes/${id}`) });
  const [token, setToken] = useState(DEMO_PAYMENT_TOKEN);
  const [autopay, setAutopay] = useState(true);
  // Same key for every retry of this purchase: if the response is lost and the user clicks again, the server replays
  // the first result instead of charging twice.
  const key = useRef(newIdempotencyKey(`bind-${id}`));
  const bind = useMutation({
    mutationFn: () => api.post<BindResult>(`/v1/quotes/${id}/bind`, { paymentToken: token, autopay }, key.current),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      nav(`/policies/${r.policyId}`);
    },
  });

  if (quote.isLoading) return <Loading what="Loading quote" />;
  if (quote.error) return <ErrorBanner error={quote.error} />;
  const x = quote.data!;
  const bound = x.status === 'BOUND';

  return (
    <>
      <PageHeader title={`Quote for ${x.productId}`} badge={<StatusBadge status={x.status ?? ''} />} />
      <div className="two">
        <Card title="Premium">
          {(() => {
            const total = x.premium?.totalMinor ?? 0;
            const parts: [string, number | undefined][] = [['Net premium', x.premium?.netMinor], ['Tax', x.premium?.taxMinor]];
            return (
              <>
                <div className="big-figure"><small>Total per year</small>{rupees(x.premium?.totalMinor)}</div>
                {total > 0 && (
                  <div className="breakdown" aria-label="Premium composition">
                    {parts.map(([label, v]) => (
                      <div className="line" key={label}>
                        <span className="muted">{label} · {Math.round(((v ?? 0) / total) * 100)}%</span><strong className="num">{rupees(v)}</strong>
                        <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round(((v ?? 0) / total) * 100)}%` }} /></div>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ marginTop: '1rem' }}>
                  <Expandable title="Full pricing table" open>
          <table>
            <tbody>
              {(x.premium?.breakdown as { step?: string; amountMinor?: number; detail?: string }[] | undefined)?.map((b, i) => (
                <tr key={i}><td>{titleCase(b.step ?? '')}</td><td className="muted">{b.detail}</td><td className="num">{b.amountMinor === undefined ? '' : rupees(b.amountMinor)}</td></tr>
              ))}
              <tr><td>Net</td><td /><td className="num">{rupees(x.premium?.netMinor)}</td></tr>
              <tr><td>Tax</td><td /><td className="num">{rupees(x.premium?.taxMinor)}</td></tr>
              <tr className="total"><td>Total per year</td><td /><td className="num">{rupees(x.premium?.totalMinor)}</td></tr>
            </tbody>
          </table>
                  </Expandable>
                </div>
              </>
            );
          })()}
          <p className="small muted" style={{ marginTop: ".8rem" }}>Priced on {x.productId} version {x.productVersion}. Valid until {dateTime(x.expiresAt)}.</p>
        </Card>
        <Card title={bound ? 'Purchased' : 'Buy this policy'}>
          {bound ? (
            <p>This quote became <Link to={`/policies/${x.policyId}`}>a policy</Link>.</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); bind.mutate(); }} className="stack">
              <label>Payment token
                <input value={token} onChange={(e) => setToken(e.target.value)} required />
              </label>
              <p className="small muted">Demo gateway: <code>tok_visa_demo</code> succeeds, a token containing <code>decline</code> fails. No card data is handled here.</p>
              <label className="check"><input type="checkbox" checked={autopay} onChange={(e) => setAutopay(e.target.checked)} /> Renew automatically</label>
              <button type="submit" disabled={bind.isPending}>{bind.isPending ? 'Processing…' : `Pay ${rupees(x.premium?.totalMinor)}`}</button>
              <ErrorBanner error={bind.error} />
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
