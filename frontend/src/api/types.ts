import type { components } from './schema';

// Aliases over the types generated from the backend's OpenAPI document (npm run api:types), so a change to the
// API shows up here as a compile error instead of a runtime surprise.
type S = components['schemas'];
export type Claim = S['ClaimView'];
export type Policy = S['PolicyView'];
export type Quote = S['Quote'];
export type Product = S['ProductVersion'];
export type BindResult = S['BindResult'];
export type FnolResult = S['FnolResult'];
export type ApproveResult = S['ApproveResult'];
export type Refund = S['RefundView'];
export type Payment = S['Payment'];
export type History = S['History'];
export type RunView = S['RunView'];
export type RatingInput = S['RatingInput'];

export type Role = 'CUSTOMER' | 'AGENT' | 'ASSESSOR' | 'MANAGER';
export interface Me { subject: string; role: Role }

/** The claim lifecycle, in the order a claim usually moves through it. */
export const CLAIM_STATUSES = [
  'FNOL', 'TRIAGE', 'STP_APPROVED', 'ASSESSMENT', 'INVESTIGATION', 'APPROVED', 'REJECTED', 'SETTLED',
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
