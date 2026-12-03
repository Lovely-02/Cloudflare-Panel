import { useEffect, useState } from 'react';
import { Activity, ArrowRight, CheckCircle2, CircleAlert, Clock3, Cloud, Copy, Globe2, ListTree, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';
import type { DdnsStatus, PageId } from '../types';
import { formatTime, intervalLabel, recordState, relativeTime, serviceState } from '../lib/utils';
import { PageHeading, StatusPill } from '../components/UI';
import { SyncButton } from '../components/Shell';
import { SyncHistory } from '../components/SyncHistory';

interface OverviewProps {
  token: string;
  onUnauthorized: () => void;
  status: DdnsStatus | null;
  connectionError: string;
  syncing: boolean;
  onSync: () => void;
  onNavigate: (page: PageId) => void;
  onSetup: () => void;
  notifyCopy: (message: string) => void;
}

export function Overview({ token, onUnauthorized, status, connectionError, syncing, onSync, onNavigate, onSetup, notifyCopy }: OverviewProps) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const state = serviceState(status, connectionError);
  const running = syncing || !!status?.running;
  const healthy = status?.records.filter(record => record.outcome && !record.error).length ?? 0;
  const canSync = !!status?.cloudflare_configured && !connectionError;
  const nextCheck = status?.checked_at ? status.checked_at + status.interval_seconds : null;
  const copy = async (name: string) => {
    try { await navigator.clipboard.writeText(name); notifyCopy('域名已复制'); } catch { notifyCopy('请手动选择并复制域名'); }
  };

  return <main className="page overview-page">
    <PageHeading title="概览" description="集中查看 DDNS 服务、Cloudflare 连接和域名同步状态。" actions={<SyncButton syncing={running} disabled={!canSync} onClick={onSync} />} />

    {(connectionError || status?.error) && <div className="alert-banner alert-error"><CircleAlert size={19} /><div><strong>{connectionError ? '与控制服务失去连接' : '同步服务需要检查'}</strong><p>{connectionError || status?.error}</p></div>{connectionError && <RefreshCw className="spin" size={17} />}</div>}
    {status && !status.cloudflare_configured && <div className="alert-banner alert-setup"><span className="alert-icon"><Cloud size={20} /></span><div><strong>完成 Cloudflare 连接</strong><p>配置 API Token 后，即可自动同步域名解析。</p></div><button className="button button-secondary" onClick={onSetup}>开始配置<ArrowRight size={16} /></button></div>}

    <section className="panel overview-status">
      <div className={`overview-status-icon service-${state.tone}`}><Activity size={24} /></div>
      <div className="overview-status-copy"><div><h2>DDNS 服务</h2><StatusPill tone={state.tone} label={state.label} pulse={running} /></div><p>{state.detail}</p></div>
      <div className="overview-status-meta"><span>公网 IPv4</span><strong>{status?.ipv4 ?? '等待检测'}</strong></div>
      <button className="button button-secondary" onClick={() => onNavigate('sync')}>查看同步记录<ArrowRight size={15} /></button>
    </section>

    <section className="metric-grid" aria-label="运行指标">
      <Metric icon={Globe2} label="公网 IPv4" value={status?.ipv4 ?? '—'} detail={status?.ipv4 ? '当前公网出口地址' : '尚未获取地址'} mono />
      <Metric icon={CheckCircle2} label="同步记录" value={`${healthy} / ${status?.records.length ?? 0}`} detail={healthy === (status?.records.length ?? 0) && healthy > 0 ? '全部记录正常' : '正常 / 全部记录'} />
      <Metric icon={Clock3} label="最近检测" value={status?.checked_at ? relativeTime(status.checked_at, now) : '尚未检测'} detail={formatTime(status?.checked_at ?? null)} />
      <Metric icon={RefreshCw} label="检测频率" value={intervalLabel(status?.interval_seconds ?? 300)} detail={nextCheck ? `下次 ${formatTime(nextCheck, false)}` : '等待首次检测'} />
    </section>

    <div className="overview-columns">
      <section className="panel records-preview">
        <header className="panel-header"><div><span className="panel-icon"><ListTree size={18} /></span><div><h2>最近同步记录</h2><p>受 DDNS 管理的 A 记录</p></div></div><button className="text-button" onClick={() => onNavigate('sync')}>查看全部<ArrowRight size={14} /></button></header>
        <div className="preview-records">
          {(status?.records ?? []).slice(0, 5).map(record => { const recordStatus = recordState(record, running); return <div className="preview-record" key={record.name}>
            <span className="domain-icon"><Globe2 size={17} /></span><div className="record-domain"><strong>{record.name}</strong><small>{status?.ipv4 ?? '等待公网 IP'}</small></div><StatusPill tone={recordStatus.tone} label={recordStatus.label} />
            <button className="icon-button subtle" onClick={() => void copy(record.name)} aria-label={`复制 ${record.name}`}><Copy size={14} /></button>
          </div>; })}
          {!status && <div className="loading-state"><span className="loader-orbit" /><strong>正在读取运行状态</strong></div>}
          {status && !status.records.length && <div className="empty-compact"><Cloud size={24} /><strong>还没有同步域名</strong><p>添加域名后，记录会显示在这里。</p><button className="text-button" onClick={onSetup}>添加配置<ArrowRight size={14} /></button></div>}
        </div>
      </section>

      <aside className="overview-side">
        <section className="panel sync-schedule"><header className="panel-header"><div><span className="panel-icon"><Clock3 size={18} /></span><div><h2>同步计划</h2><p>自动检测与更新</p></div></div></header><dl className="detail-list"><div><dt>检测间隔</dt><dd>{intervalLabel(status?.interval_seconds ?? 300)}</dd></div><div><dt>最近检测</dt><dd>{formatTime(status?.checked_at ?? null)}</dd></div><div><dt>下次预计</dt><dd>{nextCheck ? formatTime(nextCheck) : '等待首次检测'}</dd></div></dl></section>
        <section className="panel quick-links"><header><h2>常用操作</h2></header><button onClick={() => onNavigate('dns')}><Globe2 size={17} /><span><strong>管理 DNS</strong><small>编辑 Cloudflare 解析记录</small></span><ArrowRight size={15} /></button><button onClick={() => onNavigate('settings')}><Settings2 size={17} /><span><strong>调整同步设置</strong><small>域名、频率与公网 IP 来源</small></span><ArrowRight size={15} /></button></section>
      </aside>
    </div>
    <SyncHistory token={token} checkedAt={status?.checked_at ?? null} onUnauthorized={onUnauthorized} onViewAll={() => onNavigate('sync')} />
    <div className="overview-footnote"><ShieldCheck size={14} />凭据仅保存在本地服务中，面板不会展示已保存的 Cloudflare Token。</div>
  </main>;
}

function Metric({ icon: Icon, label, value, detail, mono = false }: { icon: typeof Globe2; label: string; value: string; detail: string; mono?: boolean }) {
  return <article className="panel metric-card"><div className="metric-top"><span className="metric-icon"><Icon size={17} /></span><span className="metric-label">{label}</span></div><strong className={`metric-value ${mono ? 'mono' : ''}`} title={value}>{value}</strong><span className="metric-detail">{detail}</span></article>;
}
