import '../styles/resources.css';
import { useCallback, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, useResource } from '../hooks/useResource';
import { Modal, StatusPill, useConfirm } from '../components/UI';
import { CloudflareRequestError, listScopedCloudflare, scopedCloudflare } from '../lib/api';
import type { ScopedCloudflareRequest } from '../lib/api';
import { ResourceDetails } from './ResourceDetails';

interface Hostname {
  id: string;
  hostname: string;
  status?: string;
  ssl?: {
    type?: string;
    method?: string;
    settings?: { min_tls_version?: string };
    status?: string;
    expires_on?: string;
    validation_records?: unknown;
    validation_errors?: unknown;
  };
  custom_origin_server?: string;
  custom_origin_sni?: string;
  custom_metadata?: Record<string, string>;
  ownership_verification?: unknown;
  ownership_verification_http?: unknown;
  verification_errors?: unknown;
}

interface FallbackOrigin {
  origin?: string;
  status?: string;
  errors?: string[];
}

const base = 'custom_hostnames';
const fallbackPath = `${base}/fallback_origin`;
const statusLabel = (status?: string) => (status === 'active' ? '有效' : (status ?? '—'));
const statusTone = (status?: string) =>
  status === 'active'
    ? 'healthy'
    : status === 'pending_validation' || status === 'initializing'
      ? 'syncing'
      : status
        ? 'warning'
        : 'idle';

export function CustomHostnames({ token, onUnauthorized }: { token: string; onUnauthorized: () => void }) {
  const confirm = useConfirm();
  const [editor, setEditor] = useState<Hostname | 'new' | 'fallback' | null>(null);
  const [search, setSearch] = useState('');
  const [certificate, setCertificate] = useState('');
  const [hostnameStatus, setHostnameStatus] = useState('');
  const editing = typeof editor === 'object' ? editor : null;

  const load = useCallback(
    async (signal: AbortSignal) => {
      const { records: hostnames, resource } = await listScopedCloudflare<Hostname>(
        token,
        onUnauthorized,
        { scope: 'zone', path: base },
        signal,
      );
      let fallback: FallbackOrigin | undefined;
      let fallbackError: string | undefined;
      try {
        const response = await scopedCloudflare<FallbackOrigin>(
          token,
          onUnauthorized,
          {
            scope: 'zone',
            method: 'GET',
            path: fallbackPath,
            resource,
          },
          signal,
        );
        fallback = response.result;
      } catch (error) {
        if (!(error instanceof CloudflareRequestError && error.status === 404))
          fallbackError = errorMessage(error);
      }
      const certificateStatuses = [
        ...new Set(hostnames.flatMap((record) => (record.ssl?.status ? [record.ssl.status] : []))),
      ];
      const hostnameStatuses = [
        ...new Set(hostnames.flatMap((record) => (record.status ? [record.status] : []))),
      ];
      hostnames.sort((first, second) => first.hostname.localeCompare(second.hostname));
      return { resource, hostnames, fallback, fallbackError, certificateStatuses, hostnameStatuses };
    },
    [token, onUnauthorized],
  );
  const { data, ready, loading, busy, loadError, actionError, setActionError, reload, perform } =
    useResource(load);

  const mutate = (method: ScopedCloudflareRequest['method'], path: string, body?: unknown) => {
    if (!data) return;
    return perform(async () => {
      await scopedCloudflare(token, onUnauthorized, {
        scope: 'zone',
        method,
        path,
        body,
        resource: data.resource,
      });
      setEditor(null);
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    const origin = field('origin');
    if (editor === 'fallback') {
      if (!origin) {
        setActionError('请输入回退源域名');
        return;
      }
      void mutate('PUT', fallbackPath, { origin });
      return;
    }
    const sni = field('sni');
    if (!origin && sni) {
      setActionError('指定 SNI 前请填写自定义源服务器');
      return;
    }
    if (editor === 'new') {
      const hostname = field('hostname');
      if (!hostname) {
        setActionError('请输入自定义主机名');
        return;
      }
      void mutate('POST', base, {
        hostname,
        ssl: {
          method: field('validation'),
          type: 'dv',
          settings: { min_tls_version: field('min_tls_version') },
        },
        ...(origin ? { custom_origin_server: origin } : {}),
        ...(sni ? { custom_origin_sni: sni } : {}),
      });
      return;
    }
    if (editing) {
      const body: Record<string, unknown> = {};
      const validation = field('validation');
      const tlsVersion = field('min_tls_version');
      const ssl: Record<string, unknown> = {};
      if (validation && validation !== editing.ssl?.method) {
        ssl.method = validation;
        ssl.type = 'dv';
      }
      if (tlsVersion && tlsVersion !== editing.ssl?.settings?.min_tls_version) {
        ssl.settings = { min_tls_version: tlsVersion };
      }
      if (Object.keys(ssl).length) body.ssl = ssl;
      if (origin !== (editing.custom_origin_server ?? '')) body.custom_origin_server = origin || null;
      if (sni !== (editing.custom_origin_sni ?? '')) body.custom_origin_sni = sni || null;
      if (Object.keys(body).length) void mutate('PATCH', `${base}/${editing.id}`, body);
      else setEditor(null);
    }
  };

  const open = (target: NonNullable<typeof editor>) => {
    setActionError('');
    setEditor(target);
  };
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (
      data?.hostnames.filter(
        (record) =>
          record.hostname.toLowerCase().includes(query) &&
          (!certificate || record.ssl?.status === certificate) &&
          (!hostnameStatus || record.status === hostnameStatus),
      ) ?? []
    );
  }, [data, search, certificate, hostnameStatus]);

  return (
    <section className="panel records-panel">
      <div className="records-toolbar">
        <strong>Cloudflare for SaaS · 自定义主机名</strong>
        <div className="cloud-actions">
          <button className="button button-secondary" disabled={busy || loading} onClick={reload}>
            刷新
          </button>
          <button className="button button-primary" disabled={!ready} onClick={() => open('new')}>
            添加自定义主机名
          </button>
        </div>
      </div>
      {loadError && (
        <p className="cloud-feedback" role="alert">
          {loadError}。请确认 Token 具备此 Zone 的 SSL 和证书权限。
        </p>
      )}
      {actionError && !editor && (
        <p className="cloud-feedback" role="alert">
          {actionError}
        </p>
      )}
      {loading && (
        <p className="cloud-feedback" role="status">
          正在读取自定义主机名…
        </p>
      )}
      {data && (
        <>
          <div className="records-toolbar">
            <div>
              <strong>回退源</strong>{' '}
              <span>
                {data.fallback?.origin ?? '—'} · {statusLabel(data.fallback?.status)}
              </span>
              {data.fallbackError && <p role="alert">{data.fallbackError}</p>}
              {data.fallback?.errors?.map((error) => (
                <p key={error}>{error}</p>
              ))}
            </div>
            <div className="cloud-actions">
              <button
                className="button button-secondary"
                disabled={!ready || !!data.fallbackError}
                onClick={() => open('fallback')}
              >
                {data.fallback?.origin ? '编辑回退源' : '设置回退源'}
              </button>
              {!!data.fallback?.origin && (
                <button
                  className="button button-danger"
                  disabled={!ready}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: '删除回退源',
                        description: '依赖该回退源的自定义主机名可能无法访问。此操作会立即生效。',
                        confirmText: '删除回退源',
                      })
                    )
                      void mutate('DELETE', fallbackPath);
                  }}
                >
                  删除回退源
                </button>
              )}
            </div>
          </div>
          <div className="cloud-options">
            <div className="search-field">
              <input
                aria-label="搜索自定义主机名"
                placeholder="搜索主机名…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <label>
              证书状态{' '}
              <select value={certificate} onChange={(event) => setCertificate(event.target.value)}>
                <option value="">全部</option>
                {data.certificateStatuses.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              主机名状态{' '}
              <select value={hostnameStatus} onChange={(event) => setHostnameStatus(event.target.value)}>
                <option value="">全部</option>
                {data.hostnameStatuses.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="cloud-table-scroll">
            <table className="cloud-table">
              <thead>
                <tr>
                  <th>主机名</th>
                  <th>证书状态</th>
                  <th>到期日期</th>
                  <th>主机名状态</th>
                  <th>源服务器</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((record) => (
                  <tr key={record.id}>
                    <td data-label="主机名">
                      <strong>{record.hostname}</strong>
                      <ResourceDetails label="验证详情">
                        {() => (
                          <pre className="hostname-verification">
                            {JSON.stringify(
                              {
                                ownership: record.ownership_verification,
                                ownership_http: record.ownership_verification_http,
                                ssl: record.ssl?.validation_records,
                                errors: record.verification_errors,
                                ssl_errors: record.ssl?.validation_errors,
                                metadata: record.custom_metadata,
                              },
                              null,
                              2,
                            )}
                          </pre>
                        )}
                      </ResourceDetails>
                    </td>
                    <td data-label="证书状态">
                      <StatusPill
                        tone={statusTone(record.ssl?.status)}
                        label={statusLabel(record.ssl?.status)}
                      />
                    </td>
                    <td data-label="到期日期" className="mono">
                      {record.ssl?.expires_on?.slice(0, 10) ?? '—'}
                    </td>
                    <td data-label="主机名状态">
                      <StatusPill tone={statusTone(record.status)} label={statusLabel(record.status)} />
                    </td>
                    <td data-label="源服务器" className="mono">
                      {record.custom_origin_server || data.fallback?.origin || '—'}
                    </td>
                    <td data-label="操作">
                      <div className="cloud-actions">
                        <button
                          className="button button-secondary"
                          disabled={!ready}
                          onClick={() => open(record)}
                        >
                          编辑
                        </button>
                        <button
                          className="button button-danger"
                          disabled={!ready}
                          onClick={async () => {
                            if (
                              await confirm({
                                title: '删除自定义主机名',
                                description: `将删除「${record.hostname}」及其已签发的证书，相关站点可能立即无法访问。`,
                                confirmText: '删除主机名',
                              })
                            )
                              void mutate('DELETE', `${base}/${record.id}`);
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!visible.length && <p className="cloud-feedback">没有匹配的自定义主机名</p>}
          <footer className="records-panel-footer">
            <span>
              显示 {visible.length} / {data.hostnames.length} 条
            </span>
          </footer>
        </>
      )}
      <Modal
        open={editor !== null}
        title={editor === 'fallback' ? '配置回退源' : editing ? '编辑自定义主机名' : '添加自定义主机名'}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
        footer={
          <button
            className="button button-primary"
            type="submit"
            form="custom-hostname-editor"
            disabled={!ready}
          >
            保存
          </button>
        }
      >
        {editor !== null && (
          <form id="custom-hostname-editor" className="dns-editor-fields" onSubmit={submit}>
            {editor === 'new' && (
              <label>
                自定义主机名
                <input name="hostname" required maxLength={255} placeholder="app.example.com" />
              </label>
            )}
            {editing && <strong>{editing.hostname}</strong>}
            {editor !== 'fallback' && (
              <label>
                最低 TLS 版本
                <select
                  name="min_tls_version"
                  defaultValue={editor === 'new' ? '1.2' : (editing?.ssl?.settings?.min_tls_version ?? '')}
                >
                  {editor !== 'new' && <option value="">保留当前设置</option>}
                  {['1.0', '1.1', '1.2', '1.3'].map((version) => (
                    <option value={version} key={version}>
                      TLS {version}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editor === 'new' && <p>证书由 Cloudflare 提供。</p>}
            {(editor === 'new' || editing?.ssl?.type === 'dv' || editing?.ssl?.method) && (
              <label>
                证书验证方式
                <select
                  name="validation"
                  defaultValue={editor === 'new' ? 'http' : (editing?.ssl?.method ?? '')}
                >
                  {editor !== 'new' && <option value="">保留当前方式</option>}
                  <option value="http">HTTP 验证</option>
                  <option value="txt">DNS TXT 验证</option>
                  <option value="email">电子邮件验证</option>
                </select>
                <small>如果主机名已通过 CNAME 指向 SaaS 目标，可选择 HTTP 验证。</small>
              </label>
            )}
            <label>
              {editor === 'fallback' ? '回退源域名' : '自定义源服务器（留空使用回退源）'}
              <input
                name="origin"
                defaultValue={editor === 'fallback' ? data?.fallback?.origin : editing?.custom_origin_server}
                required={editor === 'fallback'}
                maxLength={255}
              />
            </label>
            {editor !== 'fallback' && (
              <label>
                源站 SNI（可选）
                <input name="sni" defaultValue={editing?.custom_origin_sni} maxLength={255} />
              </label>
            )}
            {actionError && <p role="alert">{actionError}</p>}
          </form>
        )}
      </Modal>
    </section>
  );
}
