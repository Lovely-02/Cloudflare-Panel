import type { DnsRecord, DdnsStatus, ServiceState } from '../types';

export const outcomeLabels = { created: '已创建', updated: '已更新', unchanged: '已同步' } as const;

export function formatTime(timestamp: number | null, withDate = true) {
  if (!timestamp) return '尚未检测';
  return new Intl.DateTimeFormat('zh-CN', {
    ...(withDate ? { month: '2-digit', day: '2-digit' } : {}),
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(timestamp * 1000);
}

export function relativeTime(timestamp: number | null, now: number) {
  if (!timestamp) return '等待首次检测';
  const seconds = Math.max(0, Math.floor(now / 1000 - timestamp));
  if (seconds < 10) return '刚刚更新';
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  return formatTime(timestamp);
}

export function intervalLabel(seconds: number) {
  if (seconds < 3600 && seconds % 60 === 0) return `${seconds / 60} 分钟`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`;
  return `${seconds} 秒`;
}

export function serviceState(status: DdnsStatus | null, connectionError: string): ServiceState {
  if (connectionError) return { label: '连接中断', detail: '正在尝试重新连接服务', tone: 'offline' };
  if (!status) return { label: '正在连接', detail: '读取实时运行状态', tone: 'idle' };
  if (status.running) return { label: '同步中', detail: status.cloudflare_configured ? '正在更新 DNS 记录' : '正在检测公网 IPv4', tone: 'syncing' };
  if (status.error || status.records.some(record => record.error)) return { label: '需要检查', detail: '部分服务需要你的关注', tone: 'warning' };
  if (!status.cloudflare_configured) return { label: '等待配置', detail: '连接 Cloudflare 后开始同步', tone: 'idle' };
  if (status.checked_at) return { label: '运行正常', detail: '所有系统均已就绪', tone: 'healthy' };
  return { label: '等待同步', detail: '服务已启动，等待首次检测', tone: 'idle' };
}

export function recordState(record: DnsRecord, running = false) {
  if (running) return { label: '同步中', tone: 'syncing' as const };
  if (record.error) return { label: '检查失败', tone: 'warning' as const };
  if (record.outcome) return { label: outcomeLabels[record.outcome], tone: 'healthy' as const };
  return { label: '待检测', tone: 'idle' as const };
}

export function domainParts(domain: string) {
  const parts = domain.split('.');
  return { host: parts.shift() || domain, zone: parts.join('.') };
}

export async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}
