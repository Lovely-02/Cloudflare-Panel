import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, CircleAlert, Cloud, Copy, Filter, Globe2, ListFilter, Search, Server, ShieldCheck, X } from 'lucide-react';
import type { DnsRecord, DdnsStatus } from '../types';
import { formatTime, recordState } from '../lib/utils';
import { PageHeading, StatusPill } from '../components/UI';
import { SyncButton } from '../components/Shell';

interface RecordsProps {
  status: DdnsStatus | null;
  connectionError: string;
  syncing: boolean;
  onSync: () => void;
  onSetup: () => void;
  notify: (title: string, description?: string) => void;
}

type FilterId = 'all' | 'healthy' | 'pending' | 'warning';

export function Records({ status, connectionError, syncing, onSync, onSetup, notify }: RecordsProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const running = syncing || !!status?.running;
  const records = useMemo(() => (status?.records ?? []).filter(record => {
    const matchesQuery = record.name.toLowerCase().includes(query.trim().toLowerCase());
    const state = recordState(record, false).tone;
    const matchesFilter = filter === 'all' || (filter === 'pending' ? !record.outcome && !record.error : state === filter);
    return matchesQuery && matchesFilter;
  }), [status, query, filter]);
  const counts = {
    all: status?.records.length ?? 0,
    healthy: status?.records.filter(record => !!record.outcome && !record.error).length ?? 0,
    pending: status?.records.filter(record => !record.outcome && !record.error).length ?? 0,
    warning: status?.records.filter(record => !!record.error).length ?? 0,
  };
  const copy = async (record: DnsRecord) => {
    try { await navigator.clipboard.writeText(record.name); setCopied(record.name); notify('域名已复制', record.name); window.setTimeout(() => setCopied(null), 1800); } catch { notify('复制失败', '请手动选择并复制域名。'); }
  };
  return <motion.main className="page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
    <PageHeading eyebrow="DNS RECORD MANAGEMENT" title="DNS 记录" description="集中查看域名解析与云端同步状态。" actions={<SyncButton syncing={running} disabled={!status?.cloudflare_configured || !!connectionError} onClick={onSync} />} />
    <section className="record-summary-strip">
      <div><span className="summary-orb"><Globe2 size={20} /></span><div><strong>{counts.all}</strong><span>全部记录</span></div></div><i /><div><span className="summary-dot healthy" /><div><strong>{counts.healthy}</strong><span>同步正常</span></div></div><div><span className="summary-dot idle" /><div><strong>{counts.pending}</strong><span>等待检测</span></div></div><div><span className="summary-dot warning" /><div><strong>{counts.warning}</strong><span>需要检查</span></div></div><div className="record-summary-ip"><span>PUBLIC IPv4</span><strong>{status?.ipv4 ?? '—'}</strong></div>
    </section>
    <section className="glass-panel records-panel">
      <div className="records-toolbar"><div className="search-field"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索域名…" aria-label="搜索域名" />{query && <button onClick={() => setQuery('')} aria-label="清空搜索"><X size={15} /></button>}</div><div className="record-filters"><ListFilter size={15} />{(['all', 'healthy', 'pending', 'warning'] as FilterId[]).map(id => <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{filter === id && <motion.span layoutId="record-filter" className="filter-bg" />}<span>{{ all: '全部', healthy: '正常', pending: '待检测', warning: '异常' }[id]}</span><b>{counts[id]}</b></button>)}</div></div>
      <div className="records-table-head"><span>域名 / DOMAIN</span><span>类型</span><span>解析地址</span><span>同步状态</span><span>操作</span></div>
      <motion.div layout className="records-list">
        <AnimatePresence initial={false} mode="popLayout">
          {records.map((record, index) => { const state = recordState(record, running); const isExpanded = expanded === record.name; return <motion.article layout key={record.name} className={`dns-record ${isExpanded ? 'expanded' : ''} ${record.error ? 'record-has-error' : ''}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.25, delay: index * 0.025 }}>
            <div className="dns-record-row"><button className="record-expand" onClick={() => setExpanded(isExpanded ? null : record.name)} aria-expanded={isExpanded}><span className="domain-icon"><Globe2 size={18} /></span><span className="record-domain"><strong>{record.name}</strong><small>Cloudflare · IPv4 动态解析</small></span><b className="record-type">A</b><span className="record-address">{status?.ipv4 ?? '—'}</span><StatusPill tone={state.tone} label={state.label} pulse={running} /><ChevronDown size={16} className={`record-chevron ${isExpanded ? 'rotated' : ''}`} /></button><button className="icon-button record-copy" onClick={() => copy(record)} aria-label={`复制 ${record.name}`}>{copied === record.name ? <Check size={16} /> : <Copy size={15} />}</button></div>
            <AnimatePresence initial={false}>{isExpanded && <motion.div className="record-details" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}><div className="record-details-inner"><div><span><Server size={14} /> 记录类型</span><strong>A (IPv4)</strong></div><div><span><Globe2 size={14} /> 当前解析</span><strong>{status?.ipv4 ?? '等待检测'}</strong></div><div><span><ShieldCheck size={14} /> 代理状态</span><strong>仅 DNS</strong></div><div><span><Filter size={14} /> TTL</span><strong>Auto</strong></div><div className="record-detail-time"><span>最近服务检测</span><strong>{formatTime(status?.checked_at ?? null)}</strong></div>{record.error && <p className="record-error-message"><CircleAlert size={15} />{record.error}</p>}</div></motion.div>}</AnimatePresence>
          </motion.article>; })}
        </AnimatePresence>
        {!status && <div className="records-loading"><span className="loader-orbit" /><strong>正在读取 DNS 记录</strong><p>与控制服务建立安全连接…</p></div>}
        {status && records.length === 0 && <motion.div className="records-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><span><Cloud size={31} /></span><h3>{counts.all === 0 ? '开始你的第一次 DNS 同步' : '没有找到匹配的记录'}</h3><p>{counts.all === 0 ? '配置 Cloudflare 并添加需要同步的域名。' : '尝试更换关键词或状态筛选条件。'}</p>{counts.all === 0 ? <button className="button button-primary" onClick={onSetup}>配置 Cloudflare</button> : <button className="button button-secondary" onClick={() => { setFilter('all'); setQuery(''); }}>重置筛选</button>}</motion.div>}
      </motion.div>
      {status && status.records.length > 0 && <footer className="records-panel-footer"><span>显示 {records.length} / {status.records.length} 条记录</span><span><i />数据每 4 秒自动刷新</span></footer>}
    </section>
  </motion.main>;
}
