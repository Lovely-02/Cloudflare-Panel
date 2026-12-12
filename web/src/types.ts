export type PageId = 'overview' | 'sync' | 'dns' | 'tunnels' | 'hostnames' | 'logs' | 'settings' | 'security';
export type Theme = 'dark' | 'light';
export type RecordOutcome = 'created' | 'updated' | 'unchanged';

export interface DnsRecord {
  name: string;
  outcome: RecordOutcome | null;
  error: string | null;
  details?: { content: string; ttl: number; proxied: boolean } | null;
}

export interface DdnsStatus {
  cloudflare_configured: boolean;
  running: boolean;
  checked_at: number | null;
  ipv4: string | null;
  error: string | null;
  interval_seconds: number;
  records: DnsRecord[];
}

export interface SettingsResponse {
  zone_id: string;
  has_webhook_url: boolean;
  webhook_failure_threshold: number;
  host: string;
  port: number;
  interval_seconds: number;
  domains: string[];
  trusted_proxies: string[];
  ip_urls: string[];
  has_cloudflare_token: boolean;
}

export interface SettingsPayload {
  zone_id?: string;
  webhook_url: string;
  clear_webhook_url: boolean;
  webhook_failure_threshold: number;
  host: string;
  port: number;
  interval_seconds: number;
  domains: string[];
  trusted_proxies: string[];
  ip_urls: string[];
  cloudflare_token: string;
  clear_cloudflare_token: boolean;
}

export type ToastTone = 'success' | 'error' | 'info';
export interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
}

export interface ServiceState {
  label: string;
  tone: 'healthy' | 'syncing' | 'warning' | 'idle' | 'offline';
}

export type Notify = (tone: ToastTone, title: string, description?: string) => void;

export interface SyncPageProps {
  token: string;
  status: DdnsStatus;
  connectionError: string;
  syncing: boolean;
  onSync: () => void;
  onSetup: () => void;
  onUnauthorized: () => void;
  notify: Notify;
}
