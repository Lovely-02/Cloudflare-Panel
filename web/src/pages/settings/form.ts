import type { SettingsPayload, SettingsResponse } from '../../types';

export type SettingsTab = 'ddns' | 'network' | 'notifications';

export interface SettingsForm {
  domains: string;
  cloudflare_token: string;
  clear_cloudflare_token: boolean;
  has_cloudflare_token: boolean;
  zone_id: string;
  interval_seconds: string;
  ip_urls: string;
  host: string;
  port: string;
  trusted_proxies: string;
  webhook_url: string;
  clear_webhook_url: boolean;
  has_webhook_url: boolean;
  webhook_failure_threshold: string;
}

export type FieldErrors = Partial<Record<keyof SettingsForm, string>>;

export function toForm(settings: SettingsResponse): SettingsForm {
  return {
    ...settings,
    port: String(settings.port),
    interval_seconds: String(settings.interval_seconds),
    webhook_failure_threshold: String(settings.webhook_failure_threshold),
    domains: settings.domains.join('\n'),
    ip_urls: settings.ip_urls.join('\n'),
    trusted_proxies: settings.trusted_proxies.join('\n'),
    cloudflare_token: '',
    clear_cloudflare_token: false,
    webhook_url: '',
    clear_webhook_url: false,
  };
}

export function splitLines(value: string) {
  return value.split(/[\s,，]+/u).filter(Boolean);
}

function splitUrls(value: string) {
  return value
    .split(/\r?\n/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function toPayload(form: SettingsForm, original: SettingsForm): SettingsPayload {
  const zone = form.zone_id.trim().toLowerCase();
  return {
    domains: splitLines(form.domains),
    cloudflare_token: form.clear_cloudflare_token ? '' : form.cloudflare_token.trim(),
    clear_cloudflare_token: form.clear_cloudflare_token,
    // Omit an unchanged Zone ID so the server can discover a different zone after a domain edit.
    zone_id: zone === original.zone_id.toLowerCase() ? undefined : zone,
    interval_seconds: Number(form.interval_seconds),
    ip_urls: splitUrls(form.ip_urls),
    host: form.host.trim(),
    port: Number(form.port),
    trusted_proxies: splitLines(form.trusted_proxies),
    webhook_url: form.clear_webhook_url ? '' : form.webhook_url.trim(),
    clear_webhook_url: form.clear_webhook_url,
    webhook_failure_threshold: Number(form.webhook_failure_threshold),
  };
}

export function formatAddress(host: string, port: string | number) {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

function validDomain(value: string) {
  const domain = value.replace(/\.+$/u, '');
  return (
    domain.length <= 253 &&
    domain.includes('.') &&
    domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))
  );
}

export function domainError(domains: string[]) {
  if (domains.length > 20) return '最多添加 20 个同步域名。';
  if (!domains.every(validDomain)) return '请输入完整域名，每行一个。国际化域名请使用 Punycode。';
  return '';
}

function isHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !value.includes('#');
  } catch {
    return false;
  }
}

function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function validate(payload: SettingsPayload): FieldErrors {
  const errors: FieldErrors = {};
  const domains = domainError(payload.domains);
  if (domains) errors.domains = domains;
  if (payload.zone_id && !/^[a-f0-9]{32}$/u.test(payload.zone_id))
    errors.zone_id = 'Zone ID 须为 32 位十六进制字符。';
  if (!inRange(payload.interval_seconds, 60, 86400))
    errors.interval_seconds = '同步间隔需为 60–86400 之间的整数。';
  if (payload.ip_urls.length > 12) errors.ip_urls = '最多填写 12 个备用 IP 来源。';
  else if (!payload.ip_urls.every(isHttpsUrl))
    errors.ip_urls = '每行填写一个 HTTPS 地址，不能包含登录凭据或片段。';
  if (!payload.host) errors.host = '请输入监听地址。';
  if (!inRange(payload.port, 1, 65535)) errors.port = '端口需为 1–65535 之间的整数。';
  if (payload.webhook_url && !isHttpsUrl(payload.webhook_url))
    errors.webhook_url = '请输入 HTTPS 地址，不能包含登录凭据或片段。';
  if (!inRange(payload.webhook_failure_threshold, 1, 4294967295)) {
    errors.webhook_failure_threshold = '请输入 1–4294967295 之间的整数。';
  }
  return errors;
}

export function tabForField(name: string): SettingsTab {
  if (name.startsWith('webhook_')) return 'notifications';
  if (name === 'host' || name === 'port' || name === 'trusted_proxies') return 'network';
  return 'ddns';
}
