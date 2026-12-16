import type { ClaimStatus, Role } from './api/types';

/**
 * Which actions the claims-officer screen offers for a claim. The server is the authority (it re-checks role and
 * status and answers 403/409); this only decides what is worth showing, so an officer isn't offered a button that
 * is certain to fail.
 */
export interface ClaimActions {
  triage: boolean;
  assess: boolean;
  approve: boolean;
  settle: boolean;
}

export function actionsFor(status: ClaimStatus | undefined, role: Role | undefined): ClaimActions {
  const staff = role === 'ASSESSOR' || role === 'MANAGER';
  return {
    triage: staff && status === 'FNOL',
    assess: staff && (status === 'ASSESSMENT' || status === 'INVESTIGATION'),
    approve: staff && (status === 'ASSESSMENT' || status === 'INVESTIGATION'),
    settle: staff && (status === 'APPROVED' || status === 'STP_APPROVED'),
  };
}

const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/** Mirrors the server's document rules so a bad file is rejected before a claim is created. */
export function validateFiles(files: { name: string; type: string; size: number }[], maxBytes = 10 * 1024 * 1024): string | null {
  if (files.length > 10) return 'at most 10 documents per claim';
  for (const f of files) {
    if (!ALLOWED_TYPES.includes(f.type)) return `${f.name}: only PDF, JPEG and PNG files are accepted`;
    if (f.size < 1) return `${f.name} is empty`;
    if (f.size > maxBytes) return `${f.name} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`;
  }
  return null;
}

/**
 * In development the presigned URL points at the storage container on the host; the dev server proxies it under /s3 so
 * the browser stays on one origin. Anywhere else the URL is used exactly as signed.
 */
export function browserUploadUrl(url: string, dev = import.meta.env.DEV): string {
  const u = new URL(url);
  return dev && u.host === '127.0.0.1:8943' ? `/s3${u.pathname}${u.search}` : url;
}
