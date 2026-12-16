import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, type PageInfo } from '../api/client';
import { statusLabel, titleCase } from '../format';
import { Icon, type IconName } from './icons';

/* ---------- errors, badges ---------- */

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error instanceof ApiError ? error : null;
  return (
    <div className="banner error" role="alert">
      <strong>{e ? titleCase(e.code.replace(/-/g, '_')) : 'Something went wrong'}.</strong>{' '}
      {error instanceof Error ? error.message : String(error)}
      {e?.correlationId && <span className="muted"> (reference {e.correlationId})</span>}
    </div>
  );
}

const TONE: Record<string, string> = {
  SETTLED: 'good', ACTIVE: 'good', APPROVED: 'good', STP_APPROVED: 'good', RENEWED: 'good', DONE: 'good', BOUND: 'good',
  REJECTED: 'bad', LAPSED: 'bad', CANCELLED: 'bad', FAILED: 'bad', PAYMENT_FAILED: 'bad', EXPIRED: 'bad',
  INVESTIGATION: 'warn', GRACE: 'warn', MANUAL: 'warn', PENDING: 'warn', ASSESSMENT: 'info', TRIAGE: 'info', FNOL: 'info', QUOTED: 'info',
};
export const toneOf = (status: string) => TONE[status] ?? 'neutral';

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${toneOf(status)}`}>{statusLabel(status)}</span>;
}

/** Advisory output (anything produced by the AI service) is always drawn with this, never as a verified fact. */
export function AdvisoryTag({ children = 'AI-generated · advisory only' }: { children?: ReactNode }) {
  return <span className="badge advisory" title="Produced by a model. A person decides; this never approves, rejects or prices a claim.">{children}</span>;
}

/* ---------- layout pieces ---------- */

export function PageHeader({ title, subtitle, actions, badge }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}{badge}</h1>
        {subtitle && <p className="sub">{subtitle}</p>}
      </div>
      {actions && <div className="head-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, actions, flush, className }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`card${flush ? ' flush' : ''}${className ? ` ${className}` : ''}`}>
      {(title || actions) && (
        <header>
          <h2>{title}</h2>
          <div className="row">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

/** Counts up to `target` on first sight and whenever it changes. No animation (just the number) under reduced motion or without matchMedia. */
export function useCountUp(target: number, ms = 800) {
  const can = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [v, setV] = useState(can ? 0 : target);
  const from = useRef(v);
  useEffect(() => {
    if (!can) { setV(target); return; }
    const start = performance.now();
    const f = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const cur = Math.round(f + (target - f) * (1 - Math.pow(1 - p, 3)));
      from.current = cur;
      setV(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, can]);
  return v;
}

function CountUp({ n }: { n: number }) {
  return <>{useCountUp(n).toLocaleString('en-IN')}</>;
}

export type MetricTone = 'good' | 'warn' | 'bad' | 'info' | 'magenta';

export function MetricCard({ label, value, hint, icon, tone, to }: { label: string; value: ReactNode; hint?: ReactNode; icon?: IconName; tone?: MetricTone; to?: string }) {
  const inner = (
    <>
      <div className="metric-top"><span>{label}</span>{icon && <span className={`metric-icon ${tone ?? ''}`}><Icon name={icon} size={18} /></span>}</div>
      <div className="metric-value">{typeof value === 'number' ? <CountUp n={value} /> : value}</div>
      {hint && <div className="metric-hint">{hint}</div>}
    </>
  );
  const cls = `metric${tone ? ` ${tone}` : ''}`;
  return to ? <Link to={to} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

/** A section the reader can fold away (native <details>, so it works without script and with a keyboard). */
export function Expandable({ title, children, open, aside }: { title: ReactNode; children: ReactNode; open?: boolean; aside?: ReactNode }) {
  return (
    <details className="expand" open={open}>
      <summary><span>{title}</span>{aside}</summary>
      <div>{children}</div>
    </details>
  );
}

/* ---------- states ---------- */

export function Skeleton({ h = 14, w = '100%' }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} aria-hidden="true" />;
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return (
    <div role="status" className="stack" style={{ padding: '.5rem 0' }}>
      <span className="sr-only">{what}…</span>
      <Skeleton h={16} w="40%" /><Skeleton /><Skeleton w="85%" /><Skeleton w="70%" />
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" style={{ padding: '1rem 1.3rem' }} className="stack">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} h={20} />)}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function EmptyState({ icon = 'inbox', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="ico"><Icon name={icon} size={26} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <span className="ico"><Icon name="alert" size={26} /></span>
      <h3>Could not load this</h3>
      <p>{error instanceof Error ? error.message : 'Unexpected error'}{error instanceof ApiError && error.correlationId ? ` (reference ${error.correlationId})` : ''}</p>
      {onRetry && <button className="secondary" onClick={onRetry}>Try again</button>}
    </div>
  );
}

/* ---------- tables ---------- */

export function Pager({ page, onChange }: { page: PageInfo; onChange: (p: number) => void }) {
  if (page.totalPages <= 1 && page.total <= page.size) {
    return <div className="pager muted">{page.total} {page.total === 1 ? 'result' : 'results'}</div>;
  }
  return (
    <div className="pager">
      <span>
        Page {page.page} of {page.totalPages} <span className="muted">({page.total} results)</span>
      </span>
      <div className="row">
        <button className="secondary sm" disabled={page.page <= 1} onClick={() => onChange(page.page - 1)}>Previous</button>
        <button className="secondary sm" disabled={page.page >= page.totalPages} onClick={() => onChange(page.page + 1)}>Next</button>
      </div>
    </div>
  );
}

/** A sortable column header; aria-sort tells assistive tech which column is active. */
export function SortTh({ label, field, sort, dir, onSort, className }: { label: string; field: string; sort: string; dir: string; onSort: (field: string, dir: 'asc' | 'desc') => void; className?: string }) {
  const active = sort === field;
  return (
    <th className={className} aria-sort={active ? (dir === 'desc' ? 'descending' : 'ascending') : undefined}>
      <button className="link" onClick={() => onSort(field, active && dir === 'desc' ? 'asc' : 'desc')}>
        {label}{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );
}

export function SearchInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="grow">{label}
      <span className="search" style={{ width: '100%' }}>
        <Icon name="search" size={16} />
        <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  );
}

/** Single-row proportional bar with a legend; each segment links through when `to` is set. */
export interface Segment { label: string; value: number; tone: 'good' | 'bad' | 'warn' | 'info' | 'neutral'; to?: string }
const TONE_COLOUR: Record<Segment['tone'], string> = { good: 'var(--green)', bad: 'var(--red)', warn: 'var(--amber)', info: 'var(--blue)', neutral: '#8b8880' };

function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0); const [x1, y1] = p(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** Distribution of a total: a segmented bar, or a donut with the total in the middle. Same legend, same links, same numbers. */
export function SegmentBar({ segments, empty = 'No data yet.', variant = 'bar', centreLabel = 'Total' }: { segments: Segment[]; empty?: string; variant?: 'bar' | 'donut'; centreLabel?: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  if (!total) return <p className="muted small">{empty}</p>;
  const label = segments.map((s) => `${s.label} ${s.value}`).join(', ');
  const legend = (
    <div className="legend">
      {segments.map((s) => {
        const body = <><i className={s.tone} />{s.label}<strong>{s.value}</strong></>;
        return s.to ? <Link key={s.label} to={s.to}>{body}</Link> : <div key={s.label}>{body}</div>;
      })}
    </div>
  );
  if (variant === 'donut') {
    const live = segments.filter((s) => s.value > 0);
    let a = -Math.PI / 2;
    const gap = live.length > 1 ? 0.045 : 0;
    return (
      <div className="donut-wrap">
        <div className="donut">
          <svg width="170" height="170" viewBox="0 0 170 170" role="img" aria-label={label}>
            <circle cx="85" cy="85" r="64" fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="16" />
            {live.map((s) => {
              const sweep = (s.value / total) * Math.PI * 2;
              const d = live.length === 1 ? `${arc(85, 85, 64, a, a + Math.PI)}${arc(85, 85, 64, a + Math.PI, a + Math.PI * 2 - 0.001).replace('M', 'L')}` : arc(85, 85, 64, a + gap / 2, a + sweep - gap / 2);
              a += sweep;
              return <path key={s.label} d={d} fill="none" stroke={TONE_COLOUR[s.tone]} strokeWidth="16" strokeLinecap="round"><title>{`${s.label}: ${s.value}`}</title></path>;
            })}
          </svg>
          <div className="centre"><strong>{total}</strong><span>{centreLabel}</span></div>
        </div>
        {legend}
      </div>
    );
  }
  return (
    <div>
      <div className="bar" role="img" aria-label={label}>
        {segments.filter((s) => s.value > 0).map((s) => <span key={s.label} className={s.tone} style={{ flex: s.value }} title={`${s.label}: ${s.value}`} />)}
      </div>
      {legend}
    </div>
  );
}

/* ---------- dialog and toasts ---------- */

export function Modal({ title, children, onClose, footer }: { title: string; children: ReactNode; onClose: () => void; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, select, textarea');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <h2 id={titleId}>{title}</h2>
        {children}
        {footer && <div className="row end">{footer}</div>}
      </div>
    </div>
  );
}

type Toast = { id: number; text: string; tone: 'good' | 'bad' | 'info' };
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 5000);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span>{t.text}</span>
            <button aria-label="Dismiss" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** What an endpoint cannot tell us. Shown in place of invented numbers, so a gap in the API is visible rather than hidden. */
export function GapPanel({ title = 'Not available from the API', items }: { title?: string; items: string[] }) {
  return (
    <div className="gap-panel">
      <h3>{title}</h3>
      <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>
    </div>
  );
}
