import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, History } from 'lucide-react';
import { authHeaders } from '../lib/api';
import { formatTime, outcomeLabels } from '../lib/utils';
import { filterHistory, type Run } from '../lib/history';
import type { DnsRecord } from '../types';
import { RecordFilters } from './RecordFilters';
import { Pagination, usePagination } from './Pagination';
import { StatusPill } from './UI';

interface Props {
  token: string;
  checkedAt: number | null;
  onUnauthorized: () => void;
  compact?: boolean;
}

const filters = { all: '全部', success: '成功', failed: '失败' };

export function SyncHistory({ token, checkedAt, onUnauthorized, compact = false }: Props) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [refresh, setRefresh] = useState(0);
  const history = useRef<HTMLElement>(null);
  const loaded = runs !== null || error;
  useEffect(() => {
    if (loaded && !compact && location.hash === '#sync/history') history.current?.scrollIntoView();
  }, [loaded, compact]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch(`/api/sync/history${compact ? '?limit=10' : ''}`, {
          headers: authHeaders(token),
          cache: 'no-store',
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (signal.aborted) return;
        if (response.status === 401) return onUnauthorized();
        if (!response.ok) throw new Error('history');
        const entries: Run[] = await response.json();
        if (!signal.aborted) {
          setRuns(entries);
          setError(false);
        }
      } catch {
        if (!signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [token, checkedAt, compact, onUnauthorized, refresh]);

  const rows = useMemo(() => filterHistory(runs ?? [], query, filter), [runs, query, filter]);
  const { items, pagination, reset } = usePagination(rows, compact ? 5 : 20);

  return (
    <section ref={history} className="panel sync-history" aria-label="同步历史">
      <header className="panel-header">
        <div>
          <History size={18} />
          <h2>同步历史</h2>
        </div>
        {compact ? (
          <a className="text-button" href="#sync/history">
            查看全部
            <ArrowRight size={14} />
          </a>
        ) : (
          <small>最近 200 次</small>
        )}
      </header>
      {!compact && (
        <RecordFilters
          search={query}
          onSearch={(value) => {
            reset();
            setQuery(value);
          }}
          label="筛选历史域名"
          options={filters}
          filter={filter}
          onFilter={(value) => {
            reset();
            setFilter(value);
          }}
        />
      )}
      {error && (
        <div className="sync-history-message" role="status">
          无法读取同步历史{' '}
          <button className="text-button" onClick={() => setRefresh((value) => value + 1)}>
            重试
          </button>
        </div>
      )}
      {!error && !rows.length && (
        <div className="records-empty">
          <History size={28} />
          <h3>{!runs ? '正在读取同步历史…' : runs.length ? '没有符合筛选条件的同步' : '暂无同步历史'}</h3>
          {runs?.length === 0 && <p>完成首次同步后，可在这里查看检测结果。</p>}
        </div>
      )}
      {rows.length > 0 && (
        <div className="history-list">
          <div className="history-head">
            <span>检测时间</span>
            <span>触发方式</span>
            {!compact && <span>公网 IPv4</span>}
            <span>结果</span>
          </div>
          {items.map(({ run, records, failed }, index) => (
            <HistoryRow
              key={`${run.checked_at}-${index}`}
              run={run}
              records={records}
              failed={failed}
              compact={compact}
            />
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <footer className="records-panel-footer">
          <span>
            {compact ? '最近' : '共'} {rows.length} 次同步
          </span>
          <Pagination {...pagination} label="同步历史" />
        </footer>
      )}
    </section>
  );
}

function HistoryRow({
  run,
  records,
  failed,
  compact,
}: {
  run: Run;
  records: DnsRecord[];
  failed: boolean;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="history-row" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <time dateTime={new Date(run.checked_at * 1000).toISOString()}>{formatTime(run.checked_at)}</time>
        <span>{run.manual ? '手动' : '自动'}</span>
        {!compact && <span className="mono">{run.ipv4 ?? '—'}</span>}
        <StatusPill tone={failed ? 'warning' : 'healthy'} label={failed ? '失败' : '成功'} />
        <ChevronDown size={15} />
      </summary>
      {open && (
        <div className="history-details">
          {compact && <p>公网 IPv4　{run.ipv4 ?? '—'}</p>}
          {run.error && <p className="field-error">{run.error}</p>}
          <ul>
            {records.map((record) => (
              <li key={record.name}>
                <strong>{record.name}</strong>
                <span>{record.error ?? (record.outcome ? outcomeLabels[record.outcome] : '未执行')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
