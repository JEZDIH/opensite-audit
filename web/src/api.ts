import type { AuditResult, AuditStatus, AuditSummary, Category, Severity } from '../../src/core/types';

export type { AuditResult, AuditStatus, AuditSummary, Category, Severity };
export type { Finding, CheckStatus, CategoryScore } from '../../src/core/types';

export interface ServerConfig {
  version: string;
  authRequired: boolean;
  ai: { enabled: boolean; model: string | null };
  lighthouse: boolean;
  allowPrivateTargets: boolean;
  categories: Category[];
}

export interface AuditJob {
  id: string;
  url: string;
  status: AuditStatus;
  phase: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  result: AuditResult | null;
}

export interface RuleInfo {
  id: string;
  category: Category;
  title: string;
  description: string;
  severity: Severity;
  recommendation: string;
  references: string[];
  wcag: string | null;
  source: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'osa-api-token';

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body) headers.set('content-type', 'application/json');
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError('Cannot reach the OpenSite Audit server. Is it running?', 0, 'network');
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!res.ok) throw new ApiError(body?.message ?? `Request failed (HTTP ${res.status})`, res.status, body?.error ?? 'error');
  return body as T;
}

export const api = {
  config: () => request<ServerConfig>('/api/config'),
  rules: () => request<{ rules: RuleInfo[] }>('/api/rules'),
  list: (params: { limit?: number; offset?: number; url?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.limit) q.set('limit', String(params.limit));
    if (params.offset) q.set('offset', String(params.offset));
    if (params.url) q.set('url', params.url);
    return request<{ total: number; active: Omit<AuditJob, 'result'>[]; items: AuditSummary[] }>(`/api/audits?${q}`);
  },
  get: (id: string) => request<AuditJob>(`/api/audits/${encodeURIComponent(id)}`),
  create: (body: { url: string; categories?: Category[]; options?: { maxLinks?: number; formFactor?: 'mobile' | 'desktop' } }) =>
    request<AuditJob>('/api/audits', { method: 'POST', body: JSON.stringify(body) }),
  remove: (id: string) => request<void>(`/api/audits/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  explain: (id: string, findingId: string) =>
    request<{ explanation: string; model: string }>(`/api/audits/${encodeURIComponent(id)}/explain`, { method: 'POST', body: JSON.stringify({ findingId }) }),
};

/** Downloads a report through fetch so the auth token is sent, then saves it as a file. */
export async function downloadReport(id: string, format: 'html' | 'json'): Promise<void> {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(`/api/audits/${encodeURIComponent(id)}/report.${format}?download=1`, { headers });
  if (!res.ok) throw new ApiError(`Download failed (HTTP ${res.status})`, res.status, 'download');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `opensite-audit-${id}.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
