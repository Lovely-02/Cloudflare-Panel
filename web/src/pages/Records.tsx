import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, CircleAlert, Cloud, Copy, Globe2, Search, X } from 'lucide-react';
import type { DnsRecord, DdnsStatus } from '../types';
import { formatTime, recordState } from '../lib/utils';
import { PageHeading, StatusPill } from '../components/UI';
import { SyncButton } from '../components/Shell';
import { SyncHistory } from '../components/SyncHistory';

interface RecordsProps {
  token: string;
  onUnauthorized: () => void;
  status: DdnsStatus | null;
  connectionError: string;
  syncing: boolean;
  onSync: () => void;
  onSetup: () => void;
  notify: (title: string, description?: string) => void;
}
type FilterId = 'all' | 'healthy' | 'pending' | 'warning';

export function Records({ token, onUnauthorized, status, connectionError, syncing, onSync, onSetup, notify }: RecordsProps) {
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

  return <main className="page">
    <PageHeading title="DDNS 同步" description="查看受管域名、当前解析结果与每次自动检测的状态。" actions={<SyncButton syncing={running} disabled={!status?.cloudflare_configured || !!connectionError} onClick={onSync} />} />
    {status && !status.cloudflare_configured && <div className="alert-banner alert-setup"><Cloud size={20} /><div><strong>尚未连接 Cloudflare</strong><p>先添加同步域名和 API Token，再开始第一次检测。</p></div><button className="button button-primary" onClick={onSetup}>立即配置</button></div>}
    <section className="record-summary-strip" aria-label="同步记录统计">
      <Summary label="全部记录" value={counts.all} /><Summary label="同步正常" value={counts.healthy} tone="healthy" /><Summary label="等待检测" value={counts.pending} tone="idle" /><Summary label="需要检查" value={counts.warning} tone="warning" />
      <div className="record-summary-ip"><span>当前公网 IPv4</span><strong>{status?.ipv4 ?? '—'}</strong></div>
    </section>
    <section className="panel records-panel">
      <div className="records-toolbar"><div className="search-field"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="按域名搜索…" aria-label="搜索同步域名" />{query && <button onClick={() => setQuery('')} aria-label="清空搜索"><X size={15} /></button>}</div><div className="record-filters" aria-label="按状态筛选">{(['all', 'healthy', 'pending', 'warning'] as FilterId[]).map(id => <button key={id} className={filter === id ? 'active' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}><span>{{ all: '全部', healthy: '正常', pending: '待检测', warning: '异常' }[id]}</span><b>{counts[id]}</b></button>)}</div></div>
      <div className="records-table-head"><span>域名</span><span>类型</span><span>解析地址</span><span>同步状态</span><span>操作</span></div>
      <motion.div layout className="records-list">
        <AnimatePresence initial={false} mode="popLayout">
          {records.map(record => { const state = recordState(record, running); const isExpanded = expanded === record.name; return <motion.article layout key={record.name} className={`dns-record ${isExpanded ? 'expanded' : ''} ${record.error ? 'record-has-error' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="dns-record-row"><button className="record-expand" onClick={() => setExpanded(isExpanded ? null : record.name)} aria-expanded={isExpanded} aria-label={`${isExpanded ? '收起' : '展开'} ${record.name} 详情`}><span className="domain-icon"><Globe2 size={18} /></span><span className="record-domain"><strong>{record.name}</strong><small>Cloudflare · IPv4 动态解析</small></span><b className="record-type">A</b><span className="record-address">{record.details?.content ?? '—'}</span><StatusPill tone={state.tone} label={state.label} pulse={running} /><ChevronDown size={16} className={`record-chevron ${isExpanded ? 'rotated' : ''}`} /></button><button className="icon-button record-copy" onClick={() => void copy(record)} aria-label={`复制 ${record.name}`}>{copied === record.name ? <Check size={16} /> : <Copy size={15} />}</button></div>
            <AnimatePresence initial={false}>{isExpanded && <motion.div className="record-details" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
              <div className="record-details-inner">
                <div><span>记录类型</span><strong>A (IPv4)</strong></div>
                <div><span>Cloudflare 最近读取值</span><strong>{record.details?.content ?? '未获取'}</strong></div>
                <div><span>检测到的公网 IPv4</span><strong>{status?.ipv4 ?? '未获取'}</strong></div>
                <div><span>代理状态</span><strong>{record.details ? (record.details.proxied ? '已代理' : '仅 DNS') : '未获取'}</strong></div>
                <div><span>TTL</span><strong>{record.details ? (record.details.ttl === 1 ? '自动' : `${record.details.ttl} 秒`) : '未获取'}</strong></div>
                <div className="record-detail-time"><span>最近服务检测</span><strong>{formatTime(status?.checked_at ?? null)}</strong></div>
                {record.error && <p className="record-error-message"><CircleAlert size={15} />{record.error}</p>}
              </div>
            </motion.div>}</AnimatePresence>
          </motion.article>; })}
        </AnimatePresence>
        {!status && <div className="records-loading"><span className="loader-orbit" /><strong>正在读取 DNS 记录</strong><p>与控制服务建立连接…</p></div>}
        {status && records.length === 0 && <div className="records-empty"><span className="empty-icon">{counts.all === 0 ? <Cloud size={25} /> : <Search size={24} />}</span><h3>{counts.all === 0 ? '开始你的第一次 DNS 同步' : '没有找到匹配的记录'}</h3><p>{counts.all === 0 ? '配置 Cloudflare 并添加需要同步的域名。' : '尝试更换关键词或状态筛选条件。'}</p>{counts.all === 0 ? <button className="button button-primary" onClick={onSetup}>配置 Cloudflare</button> : <button className="button button-secondary" onClick={() => { setFilter('all'); setQuery(''); }}>重置筛选</button>}</div>}
      </motion.div>
      {status && status.records.length > 0 && <footer className="records-panel-footer"><span>显示 {records.length} / {status.records.length} 条记录</span><span><i />每 4 秒自动刷新</span></footer>}
    </section>
    <SyncHistory token={token} checkedAt={status?.checked_at ?? null} onUnauthorized={onUnauthorized} />
  </main>;
}
function Summary({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return <div className="summary-item">{tone && <i className={`summary-dot ${tone}`} />}<div><strong>{value}</strong><span>{label}</span></div></div>;
}
