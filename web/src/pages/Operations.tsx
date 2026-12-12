import '../styles/logs.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileText,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { PageHeading } from '../components/UI';
import { Diagnostics } from '../components/Diagnostics';
import { authHeaders } from '../lib/api';

interface LogEntry {
  id: number;
  timestamp: string;
  level: string;
  message: string;
}
interface Props {
  token: string;
  onUnauthorized: () => void;
}

const levels = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'] as const;
const levelLabels: Record<string, string> = {
  INFO: '信息',
  WARN: '警告',
  ERROR: '错误',
  DEBUG: '调试',
  TRACE: '跟踪',
};
const pad = (value: number, length = 2) => String(value).padStart(length, '0');
function formatLogTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
function formatUpdateTime(timestamp: number | null) {
  if (!timestamp) return '等待读取';
  const date = new Date(timestamp);
  return `更新于 ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function Operations({ token, onUnauthorized }: Props) {
  const [level, setLevel] = useState('');
  const [query, setQuery] = useState('');
  const [keyword, setKeyword] = useState('');
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logState, setLogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const consoleRef = useRef<HTMLDivElement>(null);
  const before = cursors.at(-1);
  const pageLogs = useMemo(() => logs.slice(0, 100), [logs]);
  const visibleLogs = useMemo(
    () => (level ? pageLogs.filter((log) => log.level.toUpperCase() === level) : pageLogs),
    [level, pageLogs],
  );
  const counts = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const log of pageLogs) {
      const key = log.level.toUpperCase();
      totals[key] = (totals[key] ?? 0) + 1;
    }
    return totals;
  }, [pageLogs]);

  useEffect(() => {
    const next = query.trim();
    if (next === keyword) return;
    const timer = window.setTimeout(() => {
      setCursors((current) => (current.length ? [] : current));
      setKeyword(next);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, keyword]);

  useEffect(() => {
    if (!autoRefresh || before !== undefined || logState === 'loading') return;
    const timer = window.setTimeout(() => {
      if (document.hidden) return;
      setCursors([]);
      setRevision((value) => value + 1);
    }, 5000);
    function resume() {
      if (!document.hidden) setRevision((value) => value + 1);
    }
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [autoRefresh, before, logState]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (keyword) params.set('q', keyword);
    if (before !== undefined) params.set('before', String(before));

    async function readLogs() {
      setLogState('loading');
      try {
        const response = await fetch('/api/logs?' + params, {
          headers: authHeaders(token),
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          onUnauthorized();
          return;
        }
        if (!response.ok) throw new Error('logs');
        const entries: LogEntry[] = await response.json();
        if (!Array.isArray(entries)) throw new Error('logs');
        if (controller.signal.aborted) return;
        setLogs(entries);
        setLastUpdated(Date.now());
        setLogState('ready');
      } catch {
        if (!controller.signal.aborted) setLogState('error');
      }
    }

    void readLogs();
    return () => controller.abort();
  }, [token, onUnauthorized, keyword, before, revision]);

  useEffect(() => {
    if (autoRefresh)
      consoleRef.current?.scrollTo({
        top: 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
  }, [logs, autoRefresh]);

  const refresh = () => {
    setCursors([]);
    setRevision((value) => value + 1);
  };

  return (
    <main className="page operations-page">
      <PageHeading title="运行日志" description="查看服务事件、筛选运行记录并排查连接问题。" />

      <section className="panel log-panel" aria-label="应用日志">
        <header className="panel-header log-panel-header">
          <div>
            <span className="panel-icon">
              <Terminal size={18} />
            </span>
            <div>
              <h2>日志控制台</h2>
              <p>按写入时间倒序排列 · 每页最多 100 条</p>
            </div>
          </div>
          <span className="log-update-status" role="status">
            <i className={autoRefresh ? 'active' : ''} />
            {formatUpdateTime(lastUpdated)}
          </span>
        </header>

        <div className="log-toolbar">
          <div className="log-level-filters" role="group" aria-label="按日志级别筛选">
            <button
              type="button"
              className={!level ? 'active' : ''}
              aria-pressed={!level}
              onClick={() => setLevel('')}
            >
              <span>全部</span>
              <b>{pageLogs.length}</b>
            </button>
            {levels.map((item) => (
              <button
                type="button"
                key={item}
                data-level={item}
                className={level === item ? 'active' : ''}
                aria-pressed={level === item}
                onClick={() => setLevel((current) => (current === item ? '' : item))}
              >
                <i />
                {item}
                <b>{counts[item] ?? 0}</b>
              </button>
            ))}
          </div>
          <div className="log-tools">
            <div className="log-search">
              <Search size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索日志内容…"
                aria-label="搜索日志内容"
                maxLength={200}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="清空日志搜索">
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              type="button"
              className={`log-follow ${autoRefresh ? 'active' : ''}`}
              role="switch"
              aria-checked={autoRefresh}
              onClick={() => {
                if (!autoRefresh) refresh();
                setAutoRefresh((value) => !value);
              }}
              title="开启后每 5 秒读取最新日志"
            >
              <span className="switch-track">
                <i />
              </span>
              <span>自动刷新</span>
            </button>
            <button
              type="button"
              className="icon-button log-refresh"
              onClick={refresh}
              disabled={logState === 'loading'}
              aria-label="刷新日志"
              title="刷新日志"
            >
              <RefreshCw size={16} className={logState === 'loading' ? 'spin' : ''} />
            </button>
          </div>
        </div>

        <div
          className="log-console"
          ref={consoleRef}
          tabIndex={0}
          role="log"
          aria-label="服务运行日志"
          aria-live="off"
        >
          {logState === 'loading' && !logs.length && (
            <div className="log-console-state">
              <span className="loader-orbit" />
              <strong>正在读取日志…</strong>
            </div>
          )}
          {logState === 'error' && !logs.length && (
            <div className="log-console-state log-console-error">
              <CircleAlert size={24} />
              <strong>无法读取日志</strong>
              <p>请检查服务连接后重试。</p>
              <button type="button" className="button button-secondary" onClick={refresh}>
                重新加载
              </button>
            </div>
          )}
          {logState === 'error' && !!logs.length && (
            <div className="log-inline-error" role="alert">
              <CircleAlert size={15} />
              <span>刷新失败，当前显示上次读取的日志。</span>
              <button type="button" onClick={refresh}>
                重试
              </button>
            </div>
          )}
          {logState === 'ready' && !visibleLogs.length && (
            <div className="log-console-state">
              <FileText size={25} />
              <strong>{logs.length ? '当前页面没有匹配此级别的日志' : '暂无日志记录'}</strong>
              <p>
                {logs.length ? '可以尝试选择“全部”或清除搜索条件。' : '服务产生事件后，日志会显示在这里。'}
              </p>
            </div>
          )}
          {!!visibleLogs.length && (
            <ul className="operations-log-list">
              {visibleLogs.map((log) => {
                const normalizedLevel = log.level.toUpperCase();
                return (
                  <li key={log.id} data-level={normalizedLevel}>
                    <time dateTime={log.timestamp}>{formatLogTime(log.timestamp)}</time>
                    <span className="log-level" title={levelLabels[normalizedLevel] ?? normalizedLevel}>
                      {normalizedLevel}
                    </span>
                    <LogMessage message={log.message} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="log-panel-footer">
          <span>
            {level ? `${levelLabels[level]} · ` : ''}显示 {visibleLogs.length} 条
            {keyword ? ` · 搜索“${keyword}”` : ''}
          </span>
          {(before !== undefined || logs.length > 100) && (
            <nav aria-label="日志分页">
              <button
                type="button"
                className="button button-secondary"
                disabled={before === undefined || logState === 'loading'}
                onClick={() => setCursors((values) => values.slice(0, -1))}
              >
                <ChevronLeft size={14} />
                上一页
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={logState !== 'ready' || logs.length <= 100}
                onClick={() => {
                  const last = pageLogs.at(-1);
                  if (last) {
                    setAutoRefresh(false);
                    setCursors((values) => [...values, last.id]);
                  }
                }}
              >
                下一页
                <ChevronRight size={14} />
              </button>
            </nav>
          )}
        </footer>
      </section>

      <Diagnostics token={token} onUnauthorized={onUnauthorized} />
    </main>
  );
}

function LogMessage({ message }: { message: string }) {
  const source = /^\[([^\]]+)\]\s*/.exec(message);
  return (
    <span className="log-message">
      {source && <b className="log-source">[{source[1]}]</b>}
      {source ? message.slice(source[0].length) : message}
    </span>
  );
}
