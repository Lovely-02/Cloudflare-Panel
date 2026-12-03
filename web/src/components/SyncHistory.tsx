import { useEffect, useState } from 'react';
import { ArrowRight, History, Search } from 'lucide-react';
import { authHeaders } from '../lib/api';
import { formatTime, outcomeLabels } from '../lib/utils';
import type { DnsRecord } from '../types';
import { StatusPill } from './UI';

interface Run {
  checked_at: number;
  manual: boolean;
  ipv4: string | null;
  error: string | null;
  records: DnsRecord[];
}

interface Props {
  token: string;
  checkedAt: number | null;
  onUnauthorized: () => void;
  onViewAll?: () => void;
}

export function SyncHistory({ token, checkedAt, onUnauthorized, onViewAll }: Props) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [refresh, setRefresh] = useState(0);
  const compact = !!onViewAll;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/sync/history${compact ? '?limit=10' : ''}`, {
          headers: authHeaders(token), cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) { onUnauthorized(); return; }
        if (!response.ok) throw new Error('history');
        const entries: Run[] = await response.json();
        if (!controller.signal.aborted) { setRuns(entries); setError(false); }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [token, checkedAt, compact, onUnauthorized, refresh]);

  const domain = query.trim().toLowerCase();
  const rows = (runs ?? []).flatMap((run, index) => {
    const records = run.records.filter(record => record.name.includes(domain));
    if (domain && !records.length) return [];
    const failed = !!run.error || records.some(record => !!record.error);
    if (filter !== 'all' && (filter === 'failed') !== failed) return [];
    return [{ run, records, failed, index }];
  });

  return <section className="panel sync-history" aria-label="同步历史">
    <header className="panel-header">
      <div><span className="panel-icon"><History size={18} /></span><div><h2>同步历史</h2><p>{compact ? '最近 10 次同步' : '最多保留最近 200 次同步'}</p></div></div>
      {onViewAll && <button className="text-button" onClick={onViewAll}>查看全部<ArrowRight size={14} /></button>}
    </header>
    {!compact && <div className="records-toolbar">
      <label className="search-field"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="筛选域名…" aria-label="筛选历史域名" /></label>
      <div className="record-filters" aria-label="筛选同步结果">
        {[['all', '全部'], ['success', '成功'], ['failed', '失败']].map(([value, label]) => <button key={value} aria-pressed={filter === value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>)}
      </div>
    </div>}
    {error && <div className="sync-history-message" role="status">无法读取同步历史 <button className="text-button" onClick={() => setRefresh(value => value + 1)}>重试</button></div>}
    {!error && !rows.length && <p className="sync-history-message">{runs === null ? '正在读取同步历史…' : runs.length ? '没有符合筛选条件的同步。' : '暂无同步历史。'}</p>}
    {rows.map(({ run, records, failed, index }) => <details className="sync-history-run" key={run.checked_at || index}>
      <summary><time dateTime={new Date(run.checked_at * 1000).toISOString()}>{formatTime(run.checked_at)}</time><span>{run.manual ? '手动' : '自动'}</span><span>{run.ipv4 ?? '—'}</span><StatusPill tone={failed ? 'warning' : 'healthy'} label={failed ? '失败' : '成功'} /></summary>
      {run.error && <p className="sync-history-error">{run.error}</p>}
      <ul>{records.map(record => <li key={record.name}><strong>{record.name}</strong><span>{record.error ?? (record.outcome ? outcomeLabels[record.outcome] : '未执行')}</span></li>)}</ul>
    </details>)}
  </section>;
}
