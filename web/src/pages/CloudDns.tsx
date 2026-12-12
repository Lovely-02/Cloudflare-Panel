import '../styles/resources.css';
import { useCallback, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Plus, RefreshCw, Search } from 'lucide-react';
import { authHeaders } from '../lib/api';
import { useConfirm } from '../components/UI';
import { Pagination, usePagination } from '../components/Pagination';
import { useResource } from '../hooks/useResource';
import { DnsEditor } from './dns/DnsEditor';
import { DnsRecordRow } from './dns/DnsRecordRow';
import { displayType, matchesSearch } from './dns/records';
import type { CloudRecord } from './dns/records';

interface ZoneRecords {
  zone: string;
  records: CloudRecord[];
  managed_names: string[];
  usage?: { record_quota?: number; record_usage?: number };
}

interface Props {
  token: string;
  onUnauthorized: () => void;
}

export function CloudDns({ token, onUnauthorized }: Props) {
  const confirm = useConfirm();
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [proxyFilter, setProxyFilter] = useState('');
  const [sort, setSort] = useState('name');
  const [details, setDetails] = useState(true);
  const [importProxy, setImportProxy] = useState('');
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [editor, setEditor] = useState<CloudRecord | 'new' | null>(null);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const response = await fetch('/api/dns', { headers: authHeaders(token), cache: 'no-store', signal });
      if (response.status === 401 && !signal.aborted) onUnauthorized();
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? `请求失败（${response.status}）`);
      if (!Array.isArray(data?.records)) throw new Error('DNS 记录响应无效');
      signal.throwIfAborted();
      setChecked(new Set());
      return data as ZoneRecords;
    },
    [token, onUnauthorized],
  );
  const {
    data: zone,
    ready: canWrite,
    busy,
    loading,
    loadError,
    actionError,
    setActionError,
    notice,
    reload,
    perform,
  } = useResource(load);

  const request = async (path: string, init?: RequestInit, options?: Record<string, string>) => {
    const response = await fetch(
      `/api/dns${path}?${new URLSearchParams({ zone: zone?.zone ?? '', ...options })}`,
      {
        ...init,
        cache: 'no-store',
        headers: { ...authHeaders(token), ...init?.headers },
      },
    );
    if (response.status === 401) onUnauthorized();
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error ?? `请求失败（${response.status}）`);
    }
    return response;
  };

  const managedNames = useMemo(() => new Set(zone?.managed_names?.map((name) => name.toLowerCase())), [zone]);
  const isManaged = (record: CloudRecord) =>
    record.type === 'A' && managedNames.has(record.name.toLowerCase());

  const jsonRequest = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const save = (payload: object) => {
    void perform(async () => {
      const creating = editor === 'new';
      if (!editor) return '';
      await request(
        editor === 'new' ? '' : `/records/${editor.id}`,
        jsonRequest(creating ? 'POST' : 'PATCH', payload),
      );
      setEditor(null);
      return creating ? 'DNS 记录已添加' : 'DNS 记录已更新';
    }, 'always');
  };

  const remove = async () => {
    const ids = [...checked];
    const includesManaged = zone?.records.some((record) => checked.has(record.id) && isManaged(record));
    const warning = includesManaged ? ' 所选 DDNS 记录可能在下次同步时重新创建。' : '';
    if (
      !(await confirm({
        title: '删除 DNS 记录',
        description: `确定删除这 ${ids.length} 条 Cloudflare DNS 记录？${warning}`,
        confirmText: '删除记录',
      }))
    )
      return;
    void perform(async () => {
      await request('/batch-delete', jsonRequest('POST', { ids }));
      return `已删除 ${ids.length} 条记录`;
    }, 'always');
  };

  const upload = async (file?: File) => {
    if (!file) return;
    if (file.size === 0 || file.size > 256 * 1024) {
      setActionError('请选择 1 字节至 256 KiB 的 BIND 区域文件');
      return;
    }
    if (
      !(await confirm({
        title: '导入 BIND 区域文件',
        description: `确定将 ${file.name} 导入当前 Cloudflare Zone？文件中的记录将提交至 Cloudflare。`,
        confirmText: '开始导入',
      }))
    )
      return;
    void perform(async () => {
      const response = await request(
        '/import',
        { method: 'POST', body: file },
        importProxy ? { proxied: importProxy } : undefined,
      );
      const result = await response.json();
      return `导入完成，新增 ${result.recs_added ?? '—'} 条，文件包含 ${result.total_records_parsed ?? '—'} 条记录`;
    }, 'always');
  };

  const download = () =>
    void perform(async () => {
      const response = await request('/export');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `dns-${zone?.zone}.zone`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return '区域文件已导出';
    }, 'never');

  const types = useMemo(() => [...new Set(zone?.records.map(displayType))].sort(), [zone]);
  const sorted = useMemo(() => {
    const records = zone?.records.slice() ?? [];
    if (sort === 'ttl') return records.sort((a, b) => a.ttl - b.ttl);
    if (sort === 'type') return records.sort((a, b) => displayType(a).localeCompare(displayType(b)));
    return records.sort((a, b) => a.name.localeCompare(b.name));
  }, [zone, sort]);
  const search = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      sorted.filter(
        (record) =>
          (!typeFilter || displayType(record) === typeFilter) &&
          (!proxyFilter || (proxyFilter === 'proxy' ? record.proxied : !record.proxied)) &&
          matchesSearch(record, search),
      ),
    [sorted, typeFilter, proxyFilter, search],
  );
  const { items, pagination, reset } = usePagination(visible, 50);
  const allChecked =
    visible.length > 0 && checked.size >= visible.length && visible.every((record) => checked.has(record.id));
  const toggleRow = useCallback((id: string) => {
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const toggleVisible = () => {
    const next = new Set(checked);
    for (const record of visible) {
      if (allChecked) next.delete(record.id);
      else next.add(record.id);
    }
    setChecked(next);
  };
  const edit = useCallback(
    (record: CloudRecord | 'new') => {
      setActionError('');
      setEditor(record);
    },
    [setActionError],
  );
  return (
    <section className="panel records-panel cloud-dns">
      <div className="records-toolbar">
        <div className="search-field">
          <Search size={17} />
          <input
            aria-label="搜索 Cloudflare DNS 记录"
            placeholder="搜索域名、内容、标签或注释"
            value={query}
            onChange={(event) => {
              reset();
              setQuery(event.target.value);
            }}
          />
        </div>
        <div className="cloud-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || loading}
            onClick={reload}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          <label className="button button-secondary cloud-upload" aria-disabled={!canWrite}>
            <ArrowUpFromLine size={15} />
            导入
            <input
              type="file"
              aria-label="导入区域文件"
              disabled={!canWrite}
              onChange={(event) => {
                upload(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
          <button type="button" className="button button-secondary" disabled={!canWrite} onClick={download}>
            <ArrowDownToLine size={15} />
            导出
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={!canWrite}
            onClick={() => edit('new')}
          >
            <Plus size={16} />
            添加记录
          </button>
        </div>
      </div>
      <div className="cloud-options">
        <label>
          类型{' '}
          <select
            value={typeFilter}
            onChange={(event) => {
              reset();
              setTypeFilter(event.target.value);
            }}
          >
            <option value="">全部</option>
            {types.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>
          代理{' '}
          <select
            value={proxyFilter}
            onChange={(event) => {
              reset();
              setProxyFilter(event.target.value);
            }}
          >
            <option value="">全部</option>
            <option value="proxy">已代理</option>
            <option value="dns">仅 DNS</option>
          </select>
        </label>
        <label>
          导入代理{' '}
          <select value={importProxy} onChange={(event) => setImportProxy(event.target.value)}>
            <option value="">Cloudflare 默认</option>
            <option value="true">启用代理</option>
            <option value="false">仅 DNS</option>
          </select>
        </label>
        <label>
          排序{' '}
          <select
            value={sort}
            onChange={(event) => {
              reset();
              setSort(event.target.value);
            }}
          >
            <option value="name">名称</option>
            <option value="type">类型</option>
            <option value="ttl">TTL</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={details} onChange={(event) => setDetails(event.target.checked)} />{' '}
          显示标签、注释与详情
        </label>
        <label className="mobile-select-all">
          <input
            type="checkbox"
            checked={allChecked}
            disabled={!canWrite || !visible.length}
            onChange={toggleVisible}
          />
          全选筛选结果
        </label>
        {checked.size > 0 && (
          <button
            className="button button-danger"
            disabled={!canWrite || checked.size > 100}
            onClick={() => void remove()}
          >
            删除所选 ({checked.size})
          </button>
        )}
        {checked.size > 0 && (
          <button className="text-button" onClick={() => setChecked(new Set())}>
            取消选择
          </button>
        )}
        {checked.size > 100 && <span>每次最多删除 100 条</span>}
        {pagination.pages > 1 && <span>全选覆盖全部 {visible.length} 条筛选结果</span>}
      </div>
      {loadError && (
        <p className="cloud-feedback" role="alert">
          {loadError}
        </p>
      )}
      {actionError && !editor && (
        <p className="cloud-feedback" role="alert">
          {actionError}
        </p>
      )}
      {(busy || loading || notice) && (
        <p className="cloud-feedback" role="status">
          {busy ? '正在提交请求…' : loading ? '正在读取 Cloudflare 记录…' : notice}
        </p>
      )}
      {zone && (
        <>
          <div className="cloud-table-scroll" role="region" aria-label="DNS 记录列表" tabIndex={0}>
            <table className="cloud-table">
              <thead>
                <tr>
                  <th className="cloud-select">
                    <input
                      type="checkbox"
                      aria-label="选择筛选结果中的可删除记录"
                      checked={allChecked}
                      disabled={!canWrite || !visible.length}
                      onChange={toggleVisible}
                    />
                  </th>
                  <th className="cloud-name">名称</th>
                  <th className="cloud-type">类型</th>
                  <th className="cloud-content">内容</th>
                  <th className="cloud-proxy">代理</th>
                  <th className="cloud-ttl">TTL</th>
                  {details && (
                    <>
                      <th className="cloud-tags">标签</th>
                      <th className="cloud-comment">注释</th>
                      <th className="cloud-record-details">详情</th>
                    </>
                  )}
                  <th className="cloud-actions-cell">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((record) => (
                  <DnsRecordRow
                    key={record.id}
                    record={record}
                    details={details}
                    managed={isManaged(record)}
                    canWrite={canWrite}
                    selected={checked.has(record.id)}
                    onToggle={toggleRow}
                    onEdit={edit}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {!visible.length && <p className="cloud-feedback">没有匹配的 DNS 记录</p>}
          <footer className="records-panel-footer">
            <span>
              匹配 {visible.length} / {zone.records.length} 条 DNS 记录
            </span>
            {zone.usage?.record_quota != null && (
              <span>
                已使用 {zone.usage.record_usage ?? zone.records.length} / {zone.usage.record_quota} 条
              </span>
            )}
            <Pagination {...pagination} label="DNS 记录" />
          </footer>
        </>
      )}
      {editor && (
        <DnsEditor
          record={editor === 'new' ? null : editor}
          managed={editor !== 'new' && isManaged(editor)}
          busy={busy}
          canSave={canWrite}
          error={loadError || actionError}
          onSave={save}
          onClose={() => {
            setActionError('');
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}
