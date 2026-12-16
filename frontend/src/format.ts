/** Money is an integer in paise (minor units) everywhere in the API; only the screen converts. */
export function rupees(minor: number | undefined | null): string {
  if (minor === undefined || minor === null) return '—';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(minor / 100);
}

/** Rupees typed by a person -> paise, without floating-point drift (19.99 * 100 is 1998.9999...). */
export function toMinor(rupeeText: string): number {
  const t = rupeeText.replace(/[,\s₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error('enter an amount like 1250 or 1250.50');
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

export function dateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function dateOnly(iso: string | undefined | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Whole days from now until an instant (negative once past). */
export function daysUntil(iso: string | undefined | null, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
}

export function initials(subject: string | undefined): string {
  const name = (subject ?? '?').split('@')[0];
  const parts = name.split(/[._\-\s]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

/** "asha.rao@x" -> "Asha Rao": a friendly display name from a subject that is usually an email address. */
export function displayName(subject: string | undefined): string {
  const name = (subject ?? '').split('@')[0];
  return name.split(/[._\-\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'there';
}

export function compactRupees(minor: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 }).format(minor / 100);
}

const STATUS_WORDS: Record<string, string> = { FNOL: 'Reported', STP_APPROVED: 'Auto-approved', TRIAGE: 'In triage' };
/** A status in the words a person would use; unknown statuses fall back to a tidy title case. */
export function statusLabel(s: string): string {
  return STATUS_WORDS[s] ?? titleCase(s);
}

/** A Date as the local "YYYY-MM-DDTHH:mm" string a datetime-local input expects (toISOString would give UTC digits). */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
