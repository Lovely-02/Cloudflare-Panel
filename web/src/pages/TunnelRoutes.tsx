import '../styles/resources.css';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, useResource } from '../hooks/useResource';
import { Modal, useConfirm } from '../components/UI';
import { CloudflareRequestError, listScopedCloudflare, scopedCloudflare } from '../lib/api';

interface IngressRule {
  hostname?: string;
  path?: string;
  service: string;
  [key: string]: unknown;
}

interface TunnelConfig {
  ingress?: IngressRule[];
  [key: string]: unknown;
}

interface DnsRecord {
  id: string;
  type: string;
  content: string;
  proxied?: boolean;
}

const normalizeHostname = (hostname: string) => hostname.toLowerCase().replace(/\.$/, '');

export function TunnelRoutes({
  token,
  tunnel,
  onBack,
  onUnauthorized,
}: {
  token: string;
  tunnel: { id: string; name: string };
  onBack: () => void;
  onUnauthorized: () => void;
}) {
  const confirm = useConfirm();
  const path = `cfd_tunnel/${tunnel.id}/configurations`;
  const [editor, setEditor] = useState<number | 'new' | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const { result, resource } = await scopedCloudflare<{ config?: TunnelConfig }>(
          token,
          onUnauthorized,
          {
            scope: 'account',
            method: 'GET',
            path,
          },
          signal,
        );
        return { config: result?.config ?? null, resource };
      } catch (error) {
        if (error instanceof CloudflareRequestError && error.status === 404 && error.resource) {
          return { config: null, resource: error.resource };
        }
        throw error;
      }
    },
    [token, onUnauthorized, path],
  );
  const {
    data: snapshot,
    ready,
    loading,
    busy,
    loadError,
    actionError,
    setActionError,
    reload,
    perform,
  } = useResource(load);
  const rules = snapshot?.config?.ingress ?? [];

  // Only create a DNS record in the configured zone when a matching proxy does not already exist.
  async function findDnsZone(hostname: string, target: string, account: string) {
    const { result: zone, resource } = await scopedCloudflare<{ name: string; account: { id: string } }>(
      token,
      onUnauthorized,
      { scope: 'zone', method: 'GET', path: '' },
    );
    if (zone.account?.id !== account) throw new Error('Cloudflare 账户已变更，请刷新后重试。');
    const domain = normalizeHostname(zone.name);
    if (hostname !== domain && !hostname.endsWith(`.${domain}`)) return;
    const { records } = await listScopedCloudflare<DnsRecord>(token, onUnauthorized, {
      scope: 'zone',
      resource,
      path: `dns_records?${new URLSearchParams({ 'name.exact': hostname })}`,
    });
    if (
      records.some(
        (record) => record.type === 'CNAME' && record.proxied && normalizeHostname(record.content) === target,
      )
    )
      return;
    if (records.some((record) => ['A', 'AAAA', 'CNAME', 'NS'].includes(record.type))) {
      throw new Error(`DNS 中已有与 ${hostname} 冲突的记录，请在 DNS 页面检查。`);
    }
    return resource;
  }

  const save = (updated: IngressRule[], hostname?: string) => {
    if (!snapshot) return;
    const last = updated.at(-1);
    if (!last || last.hostname || last.path) updated.push({ service: 'http_status:404' });
    return perform(async () => {
      const target = `${tunnel.id}.cfargotunnel.com`;
      const dnsZone = hostname ? await findDnsZone(hostname, target, snapshot.resource) : undefined;
      await scopedCloudflare(token, onUnauthorized, {
        scope: 'account',
        method: 'PUT',
        path,
        resource: snapshot.resource,
        expected_config: { config: snapshot.config },
        body: { config: { ...snapshot.config, ingress: updated } },
      });
      if (dnsZone) {
        try {
          await scopedCloudflare(token, onUnauthorized, {
            scope: 'zone',
            method: 'POST',
            path: 'dns_records',
            resource: dnsZone,
            body: { type: 'CNAME', name: hostname, content: target, proxied: true, ttl: 1 },
          });
        } catch (error) {
          setActionError(
            `路由已保存，但 DNS 创建未确认。可编辑该路由并重新保存以重试。详情：${errorMessage(error)}`,
          );
        }
      }
      setEditor(null);
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (editor === null) return;
    const form = new FormData(event.currentTarget);
    const hostname = normalizeHostname(String(form.get('hostname')).trim());
    const routePath = String(form.get('path')).trim();
    const service = String(form.get('service')).trim();
    if (!hostname || !service) {
      setActionError('请输入主机名和源站地址。');
      return;
    }
    if (
      rules.some(
        (rule, index) =>
          index !== editor &&
          rule.hostname &&
          normalizeHostname(rule.hostname) === hostname &&
          (rule.path ?? '') === routePath,
      )
    ) {
      setActionError('已存在相同主机名和路径的路由。');
      return;
    }
    const updated = [...rules];
    const rule: IngressRule = { ...(editor === 'new' ? {} : rules[editor]), hostname, service };
    if (routePath) rule.path = routePath;
    else delete rule.path;
    if (editor === 'new') {
      const insertion = updated.findIndex(
        (item) =>
          !item.path && (!item.hostname || (!!routePath && normalizeHostname(item.hostname) === hostname)),
      );
      updated.splice(insertion < 0 ? updated.length : insertion, 0, rule);
    } else {
      updated[editor] = rule;
    }
    void save(updated, hostname);
  };

  const current = typeof editor === 'number' ? rules[editor] : undefined;
  const hasPublicRoutes = rules.some((rule) => rule.hostname);

  return (
    <section className="panel records-panel">
      <div className="records-toolbar">
        <div>
          <button className="button button-secondary" onClick={onBack}>
            返回隧道
          </button>{' '}
          <strong>{tunnel.name} · 公开主机名路由</strong>
        </div>
        <div className="cloud-actions">
          <button
            className="button button-secondary"
            disabled={busy || loading}
            onClick={() => {
              setEditor(null);
              setActionError('');
              reload();
            }}
          >
            刷新
          </button>
          <button
            className="button button-primary"
            disabled={!ready}
            onClick={() => {
              setEditor('new');
              setActionError('');
            }}
          >
            添加路由
          </button>
        </div>
      </div>
      <p className="cloud-feedback">
        保存路由时会为当前 DNS 区域内的主机名创建或复用代理 CNAME。其他区域的主机名需手动配置
        DNS。删除路由或更换主机名后，可在 DNS 页面处理旧记录。
      </p>
      {loading && (
        <p className="cloud-feedback" role="status">
          正在读取路由…
        </p>
      )}
      {loadError && (
        <p className="cloud-feedback" role="alert">
          {loadError}
        </p>
      )}
      {actionError && editor === null && (
        <p className="cloud-feedback" role="alert">
          {actionError}
        </p>
      )}
      {snapshot && (
        <div className="cloud-table-scroll">
          <table className="cloud-table">
            <thead>
              <tr>
                <th>主机名</th>
                <th>路径</th>
                <th>源站</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rules.map(
                (rule, index) =>
                  rule.hostname && (
                    <tr key={index}>
                      <td data-label="主机名">{rule.hostname}</td>
                      <td data-label="路径">{rule.path || '所有路径'}</td>
                      <td data-label="源站">{rule.service}</td>
                      <td data-label="操作">
                        <div className="cloud-actions">
                          <button
                            className="button button-secondary"
                            disabled={!ready}
                            onClick={() => {
                              setActionError('');
                              setEditor(index);
                            }}
                          >
                            编辑
                          </button>
                          <button
                            className="button button-danger"
                            disabled={!ready}
                            onClick={async () => {
                              if (
                                await confirm({
                                  title: '删除公开路由',
                                  description: `删除「${rule.hostname}${rule.path ?? ''}」后，匹配流量将不再转发到当前源站。`,
                                  confirmText: '删除路由',
                                })
                              )
                                void save(rules.filter((_, i) => i !== index));
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {snapshot && !hasPublicRoutes && <p className="cloud-feedback">暂无公开主机名路由</p>}
      <Modal
        open={editor !== null}
        title={current ? '编辑路由' : '添加路由'}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
        footer={
          <button
            className="button button-primary"
            type="submit"
            form="tunnel-route-editor"
            disabled={!ready}
          >
            保存
          </button>
        }
      >
        {editor !== null && (
          <form id="tunnel-route-editor" className="dns-editor-fields" onSubmit={submit}>
            <label>
              公开主机名
              <input
                required
                name="hostname"
                maxLength={255}
                defaultValue={current?.hostname}
                placeholder="app.example.com"
              />
            </label>
            <label>
              路径匹配（可选）
              <input name="path" defaultValue={current?.path} placeholder="/api" />
            </label>
            <label>
              源站服务
              <input
                required
                name="service"
                defaultValue={current?.service}
                placeholder="http://localhost:8080"
              />
            </label>
            {actionError && <p role="alert">{actionError}</p>}
          </form>
        )}
      </Modal>
    </section>
  );
}
