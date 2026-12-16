import type { Product, RatingInput } from './api/types';
import { toMinor } from './format';

/**
 * What a quote form must ask for is defined by the product itself: every band factor is a number the customer gives
 * (age, members, ...), every category factor is a choice (region, ...), and the riders are optional extras. Deriving
 * the form from the product means a newly published product needs no frontend change.
 */
export interface QuoteFields {
  numeric: string[];
  categorical: { name: string; options: string[] }[];
  riders: { code: string; name: string; loadingPct?: number }[];
}

export function quoteFields(p: Product): QuoteFields {
  const rating = p.rating as { bandFactors?: Record<string, unknown>; categoryFactors?: Record<string, Record<string, number>> };
  return {
    numeric: Object.keys(rating.bandFactors ?? {}),
    categorical: Object.entries(rating.categoryFactors ?? {}).map(([name, opts]) => ({ name, options: Object.keys(opts) })),
    riders: (p.riders ?? []).map((r) => ({ code: r.code ?? '', name: r.name ?? '', loadingPct: r.loadingPct })),
  };
}

export interface QuoteFormState {
  sumInsured: string;
  numeric: Record<string, string>;
  categorical: Record<string, string>;
  riders: string[];
}

export function toRatingInput(state: QuoteFormState): RatingInput {
  const numeric: Record<string, number> = {};
  for (const [k, v] of Object.entries(state.numeric)) {
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n)) throw new Error(`${k} must be a number`);
    numeric[k] = n;
  }
  return {
    sumInsuredMinor: toMinor(state.sumInsured),
    numeric,
    categorical: state.categorical,
    riders: state.riders,
  } as RatingInput;
}
