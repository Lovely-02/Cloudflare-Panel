import type { DnsRecord, DdnsStatus, ServiceState } from '../types';

export const outcomeLabels = { created: '已创建', updated: '已更新', unchanged: '已同步' } as const;

const timeOptions: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
};
const clock = new Intl.DateTimeFormat('zh-CN', timeOptions);
const dateTime = new Intl.DateTimeFormat('zh-CN', { ...timeOptions, month: '2-digit', day: '2-digit' });

export function formatTime(timestamp: number | null, withDate = true) {
  if (timestamp === null) return '尚未检测';
  return (withDate ? dateTime : clock).format(timestamp * 1000);
}

export function intervalLabel(seconds: number) {
  if (seconds < 3600 && seconds % 60 === 0) return `${seconds / 60} 分钟`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`;
  return `${seconds} 秒`;
}

export function serviceState(status: DdnsStatus, connectionError: string): ServiceState {
  if (connectionError) return { label: '连接中断', tone: 'offline' };
  if (status.running) return { label: '同步中', tone: 'syncing' };
  if (status.error || status.records.some((record) => record.error))
    return { label: '需要检查', tone: 'warning' };
  if (!status.cloudflare_configured) return { label: '等待配置', tone: 'idle' };
  if (status.checked_at) return { label: '运行正常', tone: 'healthy' };
  return { label: '等待同步', tone: 'idle' };
}

export function recordState(record: DnsRecord, running = false) {
  if (running) return { label: '同步中', tone: 'syncing' as const };
  if (record.error) return { label: '检查失败', tone: 'warning' as const };
  if (record.outcome) return { label: outcomeLabels[record.outcome], tone: 'healthy' as const };
  return { label: '待检测', tone: 'idle' as const };
}

export function recordCounts(records: DnsRecord[]) {
  const counts = { all: records.length, healthy: 0, idle: 0, warning: 0 };
  for (const { error, outcome } of records) {
    if (error) counts.warning++;
    else if (outcome) counts.healthy++;
    else counts.idle++;
  }
  return counts;
}
