import { lazy, Suspense, useState, type ReactNode } from 'react';
import type { Datum } from './charts';
import { Card, Skeleton } from './ui';

const Bars = lazy(() => import('./charts').then((m) => ({ default: m.Bars })));
const Trend = lazy(() => import('./charts').then((m) => ({ default: m.Trend })));

/**
 * A chart in a card, with the same numbers available as a table (the accessible form, and what a keyboard or screen-reader
 * user reads). The charting library loads on demand, so pages that never draw a chart don't pay for it.
 */
export function ChartCard({ title, data, kind = 'bars', note, name, format, height, actions, horizontal }: {
  title: string; data: Datum[]; kind?: 'bars' | 'trend'; note?: ReactNode; name?: string; format?: (n: number) => string; height?: number; actions?: ReactNode; horizontal?: boolean;
}) {
  const [table, setTable] = useState(false);
  const label = name ?? 'Count';
  return (
    <Card title={title} actions={<>{actions}<button className="link" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></>}>
      {table ? (
        <table>
          <thead><tr><th>Category</th><th className="num">{label}</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td className="num">{format ? format(d.value) : d.value}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="chart" role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${format ? format(d.value) : d.value}`).join(', ')}`}>
          <Suspense fallback={<Skeleton h={height ?? 240} />}>
            {kind === 'trend' ? <Trend data={data} name={name} height={height} format={format} /> : <Bars data={data} name={name} format={format} height={height} horizontal={horizontal} />}
          </Suspense>
        </div>
      )}
      {note && <p className="small muted" style={{ marginTop: '.6rem' }}>{note}</p>}
    </Card>
  );
}
