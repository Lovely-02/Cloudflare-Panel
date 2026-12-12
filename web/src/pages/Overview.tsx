import '../styles/overview.css';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Globe2,
  ListTree,
  Settings2,
  Timer,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PageId, SyncPageProps } from '../types';
import { formatTime, intervalLabel, recordCounts, recordState, serviceState } from '../lib/utils';
import { StatusPill } from '../components/UI';
import { Landscape } from '../components/Landscape';
import { CopyButton } from '../components/CopyButton';
import { SyncButton } from '../components/SyncButton';
import { SyncHistory } from '../components/SyncHistory';

interface OverviewProps extends SyncPageProps {
  onNavigate: (page: PageId) => void;
}

export function Overview({
  status,
  connectionError,
  syncing,
  onSync,
  onNavigate,
  onSetup,
  notify,
  token,
  onUnauthorized,
}: OverviewProps) {
  const {
    records,
    checked_at: last,
    ipv4,
    interval_seconds: interval,
    cloudflare_configured: configured,
  } = status;
  const state = serviceState(status, connectionError);
  const running = syncing || status.running;
  const counts = recordCounts(records);
  const next = last && !connectionError ? formatTime(last + interval, false) : '—';
  const preview = counts.warning
    ? [...records].sort((a, b) => Number(!!b.error) - Number(!!a.error))
    : records;

  return (
    <main className="page overview-page">
      <header className="page-heading">
        <div className="overview-title">
          <h1>运行概览</h1>
          <StatusPill tone={state.tone} label={state.label} pulse={running} />
        </div>
        <div className="page-actions">
          <button className="button button-secondary" onClick={() => onNavigate('settings')}>
            <Settings2 size={16} />
            同步设置
          </button>
          {configured && <SyncButton syncing={running} disabled={!!connectionError} onClick={onSync} />}
        </div>
      </header>

      {(connectionError || status.error) && (
        <div role="alert" className="alert-banner alert-error">
          <CircleAlert size={19} />
          {connectionError || status.error} 下方显示上次读取的记录。
        </div>
      )}

      <section className="panel network-summary" aria-label="DDNS 运行状态">
        <div className="network-scene">
          <div className="overview-art">
            <Landscape compact />
          </div>
          <div className="network-address">
            <div className="ip-label">
              <Globe2 size={16} />
              公网 IPv4
            </div>
            <div className="ip-value">
              <strong>{ipv4 ?? (status.error ? '检测失败' : '等待检测')}</strong>
              {ipv4 && <CopyButton value={ipv4} label="公网 IPv4" notify={notify} />}
            </div>
            <p>{last ? '最近检测于 ' + formatTime(last) : '等待首次自动检测'}</p>
          </div>
        </div>
        {configured ? (
          <div className="metrics">
            <Metric icon={ListTree} tone="orange" label="受管域名" value={counts.all} unit="个" />
            <Metric
              icon={counts.warning ? CircleAlert : CheckCircle2}
              tone={counts.warning ? 'warning' : 'healthy'}
              label={counts.warning ? '同步异常' : '同步正常'}
              value={counts.warning || counts.healthy}
              unit={`/ ${counts.all}`}
            />
            <Metric icon={Timer} tone="blue" label="检测间隔" value={intervalLabel(interval)} />
            <Metric icon={Clock3} tone="purple" label="预计下次检测" value={running ? '检测中' : next} />
          </div>
        ) : (
          <div className="setup-prompt">
            <div>
              <h2>连接 Cloudflare</h2>
              <p>添加 API Token 和域名，开启自动同步。</p>
            </div>
            <button className="button button-primary" onClick={onSetup}>
              开始配置
              <ArrowRight size={16} />
            </button>
          </div>
        )}
      </section>

      <div className="overview-columns">
        <section className="panel domain-panel">
          <header className="panel-header">
            <div>
              <Activity size={18} />
              <h2>同步域名</h2>
            </div>
            <button className="text-button" onClick={() => onNavigate('sync')}>
              查看全部
              <ArrowRight size={15} />
            </button>
          </header>
          {preview.length ? (
            <>
              <div className="domain-line domain-head">
                <span>域名</span>
                <span>解析地址</span>
                <span>同步状态</span>
              </div>
              {preview.slice(0, 5).map((record) => (
                <div className="domain-line" key={record.name}>
                  <div className="domain-name">
                    <strong>{record.name}</strong>
                    <CopyButton value={record.name} notify={notify} />
                  </div>
                  <span className="mono">{record.details?.content ?? '—'}</span>
                  <StatusPill {...recordState(record, running)} />
                </div>
              ))}
            </>
          ) : (
            <div className="records-empty">
              <Globe2 size={28} />
              <h3>暂无同步域名</h3>
              <p>
                {configured
                  ? '在服务设置中添加需要同步的域名。'
                  : '连接 Cloudflare 后，域名和解析地址将显示在这里。'}
              </p>
            </div>
          )}
          <footer className="records-panel-footer">
            <span>
              共 {counts.all} 个域名{counts.warning > 0 && ' · 异常优先'}
            </span>
            <button className="text-button" onClick={() => onNavigate('dns')}>
              管理 DNS 记录
              <ArrowRight size={14} />
            </button>
          </footer>
        </section>
        <SyncHistory token={token} checkedAt={last} onUnauthorized={onUnauthorized} compact />
      </div>
    </main>
  );
}

function Metric({
  icon: Icon,
  tone,
  label,
  value,
  unit,
}: {
  icon: LucideIcon;
  tone: string;
  label: string;
  value: string | number;
  unit?: string;
}) {
  return (
    <div className="metric">
      <span className={`metric-icon tone-${tone}`}>
        <Icon size={20} />
      </span>
      <div>
        <span>{label}</span>
        <strong>
          {value}
          {unit && <small>{unit}</small>}
        </strong>
      </div>
    </div>
  );
}
