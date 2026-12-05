import type { SettingsPayload } from '../types';

export const authHeaders = (token: string): HeadersInit => ({ Authorization: `Session ${token}` });

const sessionKey = 'cloudflare-panel-session';

export function readSession(): string | null {
  try {
    const token = localStorage.getItem(sessionKey);
    if (token) return token;
  } catch { /* Fall back to tab storage. */ }

  try {
    const token = sessionStorage.getItem(sessionKey);
    if (token) saveSession(token);
    return token;
  } catch { return null; }
}

export function isSessionPersistent(token: string): boolean {
  try { return localStorage.getItem(sessionKey) === token; } catch { return false; }
}

export function saveSession(token: string) {
  try {
    localStorage.setItem(sessionKey, token);
  } catch {
    try { sessionStorage.setItem(sessionKey, token); } catch { /* Storage is optional. */ }
    return;
  }
  try { sessionStorage.removeItem(sessionKey); } catch { /* Storage is optional. */ }
}

export function removeSession(token: string) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[name];
      if (storage.getItem(sessionKey) === token) storage.removeItem(sessionKey);
    } catch { /* Storage is optional. */ }
  }
}

export function createSession(adminKey: string, signal: AbortSignal) {
  return fetch('/api/session', { method: 'POST', headers: { Authorization: `Bearer ${adminKey}` }, signal });
}

export function revokeSession(token: string, signal: AbortSignal) {
  return fetch('/api/session', { method: 'DELETE', headers: authHeaders(token), signal });
}

export function fetchStatus(token: string, signal?: AbortSignal) {
  return fetch('/api/status', { headers: authHeaders(token), cache: 'no-store', signal });
}

export function fetchSettings(token: string, signal?: AbortSignal) {
  return fetch('/api/settings', { headers: authHeaders(token), signal });
}

export function saveSettings(token: string, payload: SettingsPayload, signal?: AbortSignal) {
  return fetch('/api/settings', {
    method: 'PUT',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

export function requestSync(token: string, signal?: AbortSignal) {
  return fetch('/api/sync', {
    method: 'POST',
    headers: { ...authHeaders(token), 'X-DDNS-Action': 'sync' },
    signal,
  });
}

export function configureCloudflare(token: string, domains: string[], cloudflareToken: string) {
  return fetch('/api/cloudflare-token', {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ domains, token: cloudflareToken }),
  });
}

export function rotateAdminToken(token: string, replacement: string | null, signal?: AbortSignal) {
  return fetch('/api/admin-token', {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: replacement }),
    signal,
  });
}

export interface ScopedCloudflareRequest {
  scope: 'zone' | 'account';
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  resource?: string;
  expected_config?: { config: unknown };
}

export interface CloudflareResult<T> {
  result: T;
  result_info?: { total_count?: number; total_pages?: number };
}

export class CloudflareRequestError extends Error {
  constructor(readonly status: number, message: string, readonly resource?: string) { super(message); }
}

export async function scopedCloudflare<T>(
  token: string,
  onUnauthorized: () => void,
  input: ScopedCloudflareRequest,
  signal?: AbortSignal,
) {
  const response = await fetch('/api/cloudflare/request', {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(input),
    signal,
  });
  if (response.status === 401) onUnauthorized();
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.status !== 'number') {
    throw new CloudflareRequestError(response.status, data?.error ?? `面板请求失败（HTTP ${response.status}）`);
  }
  if (data.status >= 300 || data.body?.success === false) {
    const errors = data.body?.errors as { code?: number; message?: string }[] | undefined;
    const details = errors?.map(item => item.message ?? item.code).filter(Boolean).join('；');
    throw new CloudflareRequestError(data.status, details || `Cloudflare 请求失败（HTTP ${data.status}）`, data.resource);
  }
  return { ...(data.body as CloudflareResult<T>), resource: data.resource as string };
}

export async function listScopedCloudflare<T extends { id: string }>(
  token: string,
  onUnauthorized: () => void,
  input: Pick<ScopedCloudflareRequest, 'scope' | 'path' | 'resource'>,
  signal?: AbortSignal,
) {
  let resource = input.resource;
  const records: T[] = [];
  const seen = new Set<string>();
  const separator = input.path.includes('?') ? '&' : '?';
  const perPage = 50;
  for (let page = 1; ; page += 1) {
    const batch = await scopedCloudflare<T[]>(token, onUnauthorized, {
      ...input, method: 'GET', resource, path: `${input.path}${separator}page=${page}&per_page=${perPage}`,
    }, signal);
    resource = batch.resource;
    if (!Array.isArray(batch.result) || !resource) throw new Error('Cloudflare 未返回有效列表');
    const fresh = batch.result.filter(record => {
      if (seen.has(record.id)) return false;
      seen.add(record.id);
      return true;
    });
    records.push(...fresh);
    const { total_pages, total_count } = batch.result_info ?? {};
    const done = total_pages != null ? page >= total_pages
      : total_count != null ? records.length >= total_count : batch.result.length < perPage;
    if (done || !fresh.length) return { records, resource };
  }
}
