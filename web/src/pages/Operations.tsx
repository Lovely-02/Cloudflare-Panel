import { useEffect, useState } from 'react';
import { Activity, FileText } from 'lucide-react';
import { PageHeading } from '../components/UI';
import { authHeaders } from '../lib/api';

interface LogEntry {
  id: number;
  timestamp: string;
  level: string;
  message: string;
}

interface Connections {
  sources: { host: string; ipv4: string | null; error: string | null }[];
  zone_access: boolean;
  zone_configured: boolean;
}

interface WebhookCheck {
  delivered: boolean;
  status: number | null;
}

interface Props {
  token: string;
  onUnauthorized: () => void;
}

const levels = { INFO: '信息', WARN: '警告', ERROR: '错误' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });

export function Operations({ token, onUnauthorized }: Props) {
  const [level, setLevel] = useState('');
  const [query, setQuery] = useState('');
  const [keyword, setKeyword] = useState('');
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logState, setLogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [connections, setConnections] = useState<Connections | null>(null);
  const [checking, setChecking] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [sending, setSending] = useState(false);
  const [delivery, setDelivery] = useState('');
  const before = cursors.at(-1);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (level) params.set('level', level);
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
        if (response.status === 401) { onUnauthorized(); return; }
        if (!response.ok) throw new Error('logs');
        const entries: LogEntry[] = await response.json();
        if (controller.signal.aborted) return;
        setLogs(entries);
        setLogState('ready');
      } catch {
        if (!controller.signal.aborted) setLogState('error');
      }
    }

    void readLogs();
    return () => controller.abort();
  }, [token, onUnauthorized, level, keyword, before, revision]);

  async function checkConnections() {
    setChecking(true);
    setConnectionError('');
    setConnections(null);
    try {
      const response = await fetch('/api/diagnostics/connections', {
        method: 'POST', headers: authHeaders(token), signal: AbortSignal.timeout(25000),
      });
      if (response.status === 401) { onUnauthorized(); return; }
      if (!response.ok) throw new Error('connections');
      setConnections(await response.json());
    } catch {
      setConnectionError('无法完成连接诊断，请重试。');
    } finally {
      setChecking(false);
    }
  }

  async function testWebhook() {
    setSending(true);
    setDelivery('');
    try {
      const response = await fetch('/api/diagnostics/webhook', {
        method: 'POST', headers: authHeaders(token), signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401) { onUnauthorized(); return; }
      if (response.status === 409) { setDelivery('请先在服务设置中保存 Webhook 地址。'); return; }
      if (!response.ok) throw new Error('webhook');
      const result: WebhookCheck = await response.json();
      if (result.delivered) setDelivery('测试通知已送达（HTTP ' + result.status + '）。');
      else if (result.status !== null) setDelivery('接收方拒绝了测试通知（HTTP ' + result.status + '）。');
      else setDelivery('无法连接到 Webhook，请检查地址和服务端网络。');
    } catch {
      setDelivery('无法完成测试，请重试。');
    } finally {
      setSending(false);
    }
  }

  return <main className="page">
    <PageHeading title="运行日志" description="排查同步、配置和连接问题。" />
    <section className="panel sync-history" aria-label="连接诊断">
      <header className="panel-header">
        <div><span className="panel-icon"><Activity size={18} /></span><div><h2>连接诊断</h2><p>使用已保存的服务配置</p></div></div>
      </header>
      <div className="records-toolbar">
        <button className="button button-secondary" disabled={checking} onClick={() => void checkConnections()}>{checking ? '正在检查…' : '检查 IPv4 来源与 Zone'}</button>
        <button className="button button-secondary" disabled={sending} onClick={() => void testWebhook()}>{sending ? '正在发送…' : '发送 Webhook 测试通知'}</button>
      </div>
      {delivery && <p className="sync-history-message" role="status">{delivery}</p>}
      {connectionError && <p className="sync-history-message" role="alert">{connectionError}</p>}
      {connections && <div className="sync-history-message" role="status">
        <p>Cloudflare Zone DNS 读取{connections.zone_access ? '成功' : connections.zone_configured ? '失败，请检查 Token 权限与网络' : '尚未配置'}</p>
        <ul>{connections.sources.map((source, index) => <li key={index}>
          {index === 0 ? '首选来源' : '备用来源 ' + index} · {source.host} · {source.ipv4 ?? source.error}
        </li>)}</ul>
      </div>}
    </section>
    <section className="panel sync-history" aria-label="应用日志">
      <header className="panel-header">
        <div><span className="panel-icon"><FileText size={18} /></span><div><h2>应用日志</h2><p>按写入时间倒序排列</p></div></div>
        <button className="button button-secondary" onClick={() => { setCursors([]); setRevision(value => value + 1); }}>刷新</button>
      </header>
      <form className="records-toolbar" onSubmit={event => {
        event.preventDefault();
        setCursors([]);
        setKeyword(query.trim());
      }}>
        <label className="search-field"><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索日志…" aria-label="日志关键词" maxLength={200} /></label>
        <select value={level} aria-label="日志级别" onChange={event => { setCursors([]); setLevel(event.target.value); }}>
          <option value="">全部级别</option>
          {Object.entries(levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button className="button button-secondary" type="submit">搜索</button>
      </form>
      {logState === 'loading' && <p className="sync-history-message" role="status">正在读取日志…</p>}
      {logState === 'error' && <p className="sync-history-message" role="alert">无法读取日志。<button className="text-button" onClick={() => setRevision(value => value + 1)}>重试</button></p>}
      {logState === 'ready' && (logs.length === 0
        ? <p className="sync-history-message">没有符合条件的日志。</p>
        : <ul className="operations-log-list">{logs.slice(0, 100).map(log => <li key={log.id}>
            <time dateTime={log.timestamp}>{dateFormat.format(new Date(log.timestamp))}</time>
            <strong>{levels[log.level as keyof typeof levels] ?? log.level}</strong>
            <span>{log.message}</span>
          </li>)}</ul>)}
      {(before !== undefined || logs.length > 100) && <nav className="records-toolbar" aria-label="日志分页">
        <button className="button button-secondary" disabled={before === undefined || logState === 'loading'} onClick={() => setCursors(values => values.slice(0, -1))}>上一页</button>
        <button className="button button-secondary" disabled={logState !== 'ready' || logs.length <= 100} onClick={() => {
          const last = logs[99];
          if (last) setCursors(values => [...values, last.id]);
        }}>下一页</button>
      </nav>}
    </section>
  </main>;
}
