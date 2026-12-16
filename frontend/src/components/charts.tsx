import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface Datum { label: string; value: number }
const tick = { fill: 'var(--text-tertiary)', fontSize: 11.5 };
const grid = 'rgba(255,255,255,.06)';

interface TipProps { active?: boolean; label?: string; payload?: { name?: string; value?: number; color?: string }[]; format?: (n: number) => string }

/** One tooltip for every chart, in the same surface language as the rest of the UI. */
function Tip({ active, label, payload, format }: TipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <strong>{label}</strong>
      {payload.map((p) => <span key={p.name}><i style={{ background: p.color }} />{p.name}: <b style={{ color: 'var(--text)' }}>{format ? format(p.value ?? 0) : p.value}</b></span>)}
    </div>
  );
}

// A plain element, not a component: Recharts only renders SVG elements and its own chart parts as children.
const defs = (
    <defs>
      <linearGradient id="cpBar" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ff8a3d" /><stop offset="100%" stopColor="#e5457f" stopOpacity={0.85} /></linearGradient>
      <linearGradient id="cpBarH" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#e5457f" stopOpacity={0.85} /><stop offset="100%" stopColor="#ff8a3d" /></linearGradient>
      <linearGradient id="cpArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ff6b2c" stopOpacity={0.4} /><stop offset="100%" stopColor="#e5457f" stopOpacity={0} /></linearGradient>
    </defs>
);

/** Bar chart: gradient bars with rounded data ends, recessive dashed grid, the hovered bar lit. Recharts is loaded on demand by the callers. */
export function Bars({ data, height = 240, name = 'Count', format, horizontal }: { data: Datum[]; height?: number; name?: string; format?: (n: number) => string; horizontal?: boolean }) {
  const tip = <Tip format={format} />;
  // Long category names read better down the side than squeezed along the bottom.
  if (horizontal) {
    return (
      <ResponsiveContainer width="100%" height={Math.max(height, data.length * 44 + 30)}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }}>
          {defs}
          <CartesianGrid horizontal={false} stroke={grid} strokeDasharray="3 5" />
          <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={tick} tickFormatter={format} />
          <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={210} tick={tick} />
          <Tooltip cursor={{ fill: 'rgba(255,255,255,.04)' }} content={tip} />
          <Bar dataKey="value" name={name} fill="url(#cpBarH)" radius={[0, 5, 5, 0]} maxBarSize={20} animationDuration={900} />
        </BarChart>
      </ResponsiveContainer>
    );
  }
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        {defs}
        <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 5" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={tick} interval={0} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44} tick={tick} tickFormatter={format} />
        <Tooltip cursor={{ fill: 'rgba(255,255,255,.04)' }} content={tip} />
        <Bar dataKey="value" name={name} fill="url(#cpBar)" radius={[5, 5, 0, 0]} maxBarSize={38} animationDuration={900} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** One-series trend over time: a smooth gradient line with a glow fill, and a crosshair tooltip. */
export function Trend({ data, height = 240, name = 'Claims', format }: { data: Datum[]; height?: number; name?: string; format?: (n: number) => string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 10, right: 14, bottom: 0, left: 0 }}>
        {defs}
        <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 5" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={tick} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} tick={tick} tickFormatter={format} />
        <Tooltip cursor={{ stroke: 'rgba(255,255,255,.25)', strokeDasharray: '3 4' }} content={<Tip format={format} />} />
        <Area type="natural" dataKey="value" name={name} stroke="#ff6b2c" strokeWidth={2.5} fill="url(#cpArea)" animationDuration={1100}
          dot={{ r: 3.5, strokeWidth: 2, stroke: '#ff6b2c', fill: '#0a0b0e' }} activeDot={{ r: 6, strokeWidth: 2, stroke: '#ff6b2c', fill: '#fff' }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
