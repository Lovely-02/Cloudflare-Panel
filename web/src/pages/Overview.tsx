import { useEffect, useState } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import { motion } from 'framer-motion';
import { Activity, ArrowRight, CheckCircle2, ChevronRight, CircleAlert, Clock3, Cloud, Globe2, ListTree, Radio, RefreshCw, Server, ShieldCheck, TimerReset, Zap } from 'lucide-react';
import type { DdnsStatus, PageId, ServiceState } from '../types';
import { formatTime, intervalLabel, recordState, relativeTime, serviceState } from '../lib/utils';
import { NetworkOrb } from '../components/NetworkOrb';
import { PageHeading, StatusPill } from '../components/UI';
import { SyncButton } from '../components/Shell';

interface OverviewProps {
  status: DdnsStatus | null;
  connectionError: string;
  syncing: boolean;
  onSync: () => void;
  onNavigate: (page: PageId) => void;
  onSetup: () => void;
  notifyCopy: (message: string) => void;
}

const container = { hidden: {}, visible: { transition: { staggerChildren: 0.065 } } };
const item = { hidden: { opacity: 0, y: 14 }, visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const } } };

export function Overview({ status, connectionError, syncing, onSync, onNavigate, onSetup, notifyCopy }: OverviewProps) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const state = serviceState(status, connectionError);
  const running = syncing || !!status?.running;
  const healthy = status?.records.filter(record => record.outcome && !record.error).length ?? 0;
  const canSync = !!status?.cloudflare_configured && !connectionError;
  const nextCheck = status?.checked_at ? status.checked_at + status.interval_seconds : null;
  const spotlight = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty('--mouse-x', `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty('--mouse-y', `${event.clientY - rect.top}px`);
  };
  return (
    <motion.main className="page" variants={container} initial="hidden" animate="visible">
      <motion.div variants={item}><PageHeading eyebrow="NETWORK COMMAND CENTER" title="网络概览" description={`${new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(now)} · 欢迎回来，Administrator`} actions={<SyncButton syncing={running} disabled={!canSync} onClick={onSync} />} /></motion.div>
      {(connectionError || status?.error) && <motion.div variants={item} className="alert-banner alert-error"><CircleAlert size={19} /><div><strong>{connectionError ? '与控制服务失去连接' : '同步服务需要检查'}</strong><p>{connectionError || status?.error}</p></div>{connectionError && <RefreshCw className="spin" size={17} />}</motion.div>}
      {status && !status.cloudflare_configured && <motion.div variants={item} className="alert-banner alert-setup"><span className="alert-icon"><Cloud size={20} /></span><div><strong>连接你的 Cloudflare 账户</strong><p>完成 API Token 配置后，即可开始自动同步 DNS 记录。</p></div><button className="button button-secondary" onClick={onSetup}>立即配置 <ArrowRight size={16} /></button></motion.div>}
      <motion.section variants={item} className={`hero-panel ${running ? 'hero-syncing' : ''}`} onMouseMove={spotlight} style={{ '--mouse-x': '70%', '--mouse-y': '30%' } as CSSProperties}>
        <div className="hero-grid" /><div className="hero-spotlight" /><div className="hero-scanline" />
        <div className="hero-copy">
          <div className="hero-status"><StatusPill tone={state.tone} label={state.label} pulse={running || state.tone === 'healthy'} /><span>LIVE NETWORK</span></div>
          <h2>让每一次连接，<br /><em>都精准抵达。</em></h2>
          <p>智能监测公网 IP 变化，自动同步云端 DNS。<br />稳定、安全，始终保持在线。</p>
          <div className="hero-actions"><SyncButton syncing={running} disabled={!canSync} onClick={onSync}>{running ? '正在同步网络' : '立即同步网络'}</SyncButton><button className="button button-ghost" onClick={() => onNavigate('records')}>查看 DNS 记录 <ArrowRight size={16} /></button></div>
          <div className="hero-meta"><span><ShieldCheck size={14} /> 端到端安全验证</span><span><Zap size={14} /> 每 {intervalLabel(status?.interval_seconds ?? 300)}自动检测</span></div>
        </div>
        <div className="hero-visual"><NetworkOrb ip={status?.ipv4} active={running} /><div className="hero-visual-label"><span>GLOBAL NETWORK</span><i /><span>NODE 01</span></div></div>
      </motion.section>
      <motion.section variants={item} className="metric-grid" aria-label="实时运行指标">
        <Metric icon={Globe2} label="公网 IPv4" value={status?.ipv4 ?? '—'} detail={status?.ipv4 ? '当前公网出口地址' : '等待网络检测'} index="01" tone="violet" copyValue={status?.ipv4} onCopy={notifyCopy} />
        <Metric icon={ListTree} label="DNS 记录" value={String(status?.records.length ?? 0)} suffix="条" detail={`${healthy} 条记录同步正常`} index="02" tone="cyan" />
        <Metric icon={TimerReset} label="检测频率" value={intervalLabel(status?.interval_seconds ?? 300)} detail="自动监测 IP 变化" index="03" tone="blue" />
        <Metric icon={Activity} label="服务状态" value={state.label} detail={relativeTime(status?.checked_at ?? null, now)} index="04" tone={state.tone === 'warning' || state.tone === 'offline' ? 'orange' : 'green'} live={state.tone === 'healthy'} />
      </motion.section>
      <motion.div variants={item} className="overview-columns">
        <section className="glass-panel records-preview">
          <header className="panel-header"><div><span className="panel-icon"><ListTree size={17} /></span><div><h2>DNS 记录</h2><p>实时同步状态</p></div></div><button className="text-button" onClick={() => onNavigate('records')}>全部记录 <ChevronRight size={15} /></button></header>
          <div className="preview-table-head"><span>域名</span><span>类型</span><span>状态</span></div>
          <div className="preview-records">{status?.records.slice(0, 4).map((record, index) => { const recordStatus = recordState(record, running); return <motion.button layout key={record.name} className="preview-record" onClick={() => onNavigate('records')} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.35 + index * 0.06 }}><span className="domain-icon"><Globe2 size={17} /></span><span className="record-domain"><strong>{record.name}</strong><small>{record.error || `IPv4 · ${status?.ipv4 ?? '等待检测'}`}</small></span><b className="record-type">A</b><StatusPill tone={recordStatus.tone} label={recordStatus.label} pulse={running} /></motion.button>; })}{!status && <LoadingRows />}{status?.records.length === 0 && <div className="empty-compact"><Cloud size={25} /><span>尚未添加 DNS 记录</span><button onClick={onSetup}>开始配置</button></div>}</div>
        </section>
        <section className="glass-panel sync-flow-panel">
          <header className="panel-header"><div><span className="panel-icon"><Radio size={17} /></span><div><h2>同步链路</h2><p>端到端运行状态</p></div></div><span className="live-tag"><i /> LIVE</span></header>
          <SyncFlow status={status} state={state} running={running} />
          <div className="sync-schedule"><span><Clock3 size={15} /> 上次检测 <strong>{formatTime(status?.checked_at ?? null, false)}</strong></span><span><RefreshCw size={14} /> 下次检测 <strong>{nextCheck ? formatTime(nextCheck, false) : '自动安排'}</strong></span></div>
        </section>
      </motion.div>
    </motion.main>
  );
}

function Metric({ icon: Icon, label, value, suffix, detail, index, tone, live, copyValue, onCopy }: { icon: typeof Globe2; index: string; label: string; value: string; suffix?: string; detail: string; tone: string; live?: boolean; copyValue?: string | null; onCopy?: (message: string) => void }) {
  return <motion.article className={`metric-card metric-${tone}`} whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 350, damping: 24 }} onClick={() => { if (copyValue && onCopy) { void navigator.clipboard.writeText(copyValue).then(() => onCopy('公网 IPv4 已复制')); } }} style={{ cursor: copyValue ? 'copy' : undefined }}><div className="metric-top"><span className="metric-icon"><Icon size={19} /></span>{live ? <span className="metric-live"><i /> ONLINE</span> : <span className="metric-index">{index}</span>}</div><span className="metric-label">{label}</span><div className="metric-value" title={value}><motion.strong key={value} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>{value}</motion.strong>{suffix && <small>{suffix}</small>}</div><p>{detail}</p><div className="metric-glow" /></motion.article>;
}

function SyncFlow({ status, state, running }: { status: DdnsStatus | null; state: ServiceState; running: boolean }) {
  const nodes = [
    { icon: Globe2, name: '公网网络', detail: status?.ipv4 ?? '等待检测', active: !!status?.ipv4 },
    { icon: Server, name: 'DDNS 引擎', detail: state.label, active: state.tone === 'healthy' || running },
    { icon: Cloud, name: 'Cloudflare', detail: status?.cloudflare_configured ? '已安全连接' : '等待配置', active: !!status?.cloudflare_configured },
  ];
  return <div className={`sync-flow ${running ? 'flow-running' : ''}`}>{nodes.map((node, index) => <div className="flow-fragment" key={node.name}><div className="flow-node"><span className={node.active ? 'active' : ''}><node.icon size={19} /></span><div><strong>{node.name}</strong><small>{node.detail}</small></div>{node.active && <CheckCircle2 size={14} className="flow-check" />}</div>{index < nodes.length - 1 && <div className={`flow-link ${node.active ? 'active' : ''}`}><i /><ChevronRight size={12} /></div>}</div>)}</div>;
}

function LoadingRows() { return <>{[1, 2, 3].map(value => <div className="preview-record loading-row" key={value}><span className="skeleton skeleton-circle" /><span className="skeleton skeleton-text" /><span className="skeleton skeleton-small" /></div>)}</>; }



