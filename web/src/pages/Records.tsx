import { useMemo, useState } from 'react';
import { ChevronDown, CircleAlert, Cloud, Search } from 'lucide-react';
import type { DnsRecord, SyncPageProps } from '../types';
import { formatTime, recordCounts, recordState } from '../lib/utils';
import { CopyButton } from '../components/CopyButton';
import { RecordFilters } from '../components/RecordFilters';
import { PageHeading, StatusPill } from '../components/UI';
import { SyncButton } from '../components/SyncButton';
import { SyncHistory } from '../components/SyncHistory';

const filters = { all: '全部', healthy: '正常', idle: '待检测', warning: '异常' };

export function Records({
  token,
  onUnauthorized,
  status,
  connectionError,
  syncing,
  onSync,
  onSetup,
  notify,
}: SyncPageProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const running = syncing || status.running;
  const { records, ipv4, checked_at: last, cloudflare_configured: configured } = status;
  const counts = useMemo(() => recordCounts(records), [records]);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      records.filter(
        (record) =>
          (!needle || record.name.toLowerCase().includes(needle)) &&
          (filter === 'all' || recordState(record).tone === filter),
      ),
    [records, needle, filter],
  );

  return (
    <main className="page sync-page">
      <PageHeading
        title="DDNS 同步"
        description="查看受管域名的解析结果，展开记录查看代理和 TTL。"
        actions={
          configured ? (
            <SyncButton syncing={running} disabled={!!connectionError} onClick={onSync} />
          ) : (
            <button className="button button-primary" onClick={onSetup}>
              <Cloud size={17} />
              配置 Cloudflare
            </button>
          )
        }
      />
      {(connectionError || status.error) && (
        <div role="alert" className="alert-banner alert-error">
          <CircleAlert size={18} />
          {connectionError || status.error} 下方显示上次读取的结果。
        </div>
      )}
      <section className="panel records-panel">
        <RecordFilters
          label="搜索同步域名"
          search={query}
          onSearch={setQuery}
          options={filters}
          counts={counts}
          filter={filter}
          onFilter={setFilter}
        />
        <div className="records-head">
          <span>域名</span>
          <span>类型</span>
          <span>解析地址</span>
          <span>同步状态</span>
        </div>
        {visible.map((record) => {
          const isExpanded = expanded === record.name;
          return (
            <article key={record.name} className="dns-record">
              <div className="dns-record-row">
                <button
                  className="record-expand"
                  onClick={() => setExpanded(isExpanded ? null : record.name)}
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? '收起' : '展开'} ${record.name} 详情`}
                >
                  <strong>{record.name}</strong>
                  <span className="dns-type-badge tone-blue">A</span>
                  <span className="mono">{record.details?.content ?? '—'}</span>
                  <StatusPill {...recordState(record, running)} pulse={running} />
                  <ChevronDown size={16} />
                </button>
                <CopyButton value={record.name} notify={notify} />
              </div>
              {isExpanded && <RecordDetails record={record} ipv4={ipv4} last={last} />}
            </article>
          );
        })}
        {!visible.length && (
          <div className="records-empty">
            <span className="empty-icon">{!counts.all ? <Cloud size={25} /> : <Search size={24} />}</span>
            <h3>{!counts.all ? '暂无同步域名' : '没有匹配的记录'}</h3>
            {!counts.all ? (
              <p>在 Cloudflare 配置中添加域名后开始同步。</p>
            ) : (
              <button
                className="button button-secondary"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
              >
                重置筛选
              </button>
            )}
          </div>
        )}
        <footer className="records-panel-footer">
          <span>
            显示 {visible.length} / {counts.all} 条记录
          </span>
          <span>公网 IPv4　{ipv4 ?? '—'}</span>
        </footer>
      </section>
      <SyncHistory token={token} checkedAt={last} onUnauthorized={onUnauthorized} />
    </main>
  );
}

function RecordDetails({
  record,
  ipv4,
  last,
}: {
  record: DnsRecord;
  ipv4: string | null;
  last: number | null;
}) {
  const { details, error } = record;
  return (
    <dl className="record-details">
      <div>
        <dt>记录类型</dt>
        <dd>A (IPv4)</dd>
      </div>
      <div>
        <dt>Cloudflare 最近读取值</dt>
        <dd>{details?.content ?? '未获取'}</dd>
      </div>
      <div>
        <dt>公网 IPv4</dt>
        <dd>{ipv4 ?? '未获取'}</dd>
      </div>
      <div>
        <dt>代理状态</dt>
        <dd>{details ? (details.proxied ? '已代理' : '仅 DNS') : '未获取'}</dd>
      </div>
      <div>
        <dt>TTL</dt>
        <dd>{details ? (details.ttl === 1 ? '自动' : `${details.ttl} 秒`) : '未获取'}</dd>
      </div>
      <div>
        <dt>最近服务检测</dt>
        <dd>{formatTime(last)}</dd>
      </div>
      {error && (
        <div className="field-error">
          <CircleAlert size={15} />
          <dd>{error}</dd>
        </div>
      )}
    </dl>
  );
}
