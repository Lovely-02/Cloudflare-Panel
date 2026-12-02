import type { SettingsPayload } from '../types';

export const authHeaders = (token: string): HeadersInit => ({ Authorization: `Bearer ${token}` });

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
