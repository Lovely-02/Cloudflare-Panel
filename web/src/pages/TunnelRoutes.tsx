import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Modal, useConfirm } from '../components/UI';
import { CloudflareRequestError, scopedCloudflare } from '../lib/api';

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

export function TunnelRoutes({ token, tunnel, onBack, onUnauthorized }: {
  token: string;
  tunnel: { id: string; name: string };
  onBack: () => void;
  onUnauthorized: () => void;
}) {
  const confirm = useConfirm();
  const path = `cfd_tunnel/${tunnel.id}/configurations`;
  const [snapshot, setSnapshot] = useState<{ config: TunnelConfig | null; resource: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(-1);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<number | 'new' | null>(null);
  const loading = revision !== loaded;
  const rules = snapshot?.config?.ingress ?? [];
  const ready = !!snapshot && !busy && !loading && !loadError;

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const { result, resource } = await scopedCloudflare<{ config?: TunnelConfig }>(token, onUnauthorized, {
          scope: 'account', method: 'GET', path,
        }, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ config: result?.config ?? null, resource });
        setLoadError('');
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof CloudflareRequestError && error.status === 404 && error.resource) {
          setSnapshot({ config: null, resource: error.resource });
          setLoadError('');
        } else {
          setLoadError(String(error instanceof Error ? error.message : error));
        }
      } finally {
        if (!controller.signal.aborted) setLoaded(revision);
      }
    };
    void load();
    return () => controller.abort();
  }, [token, path, onUnauthorized, revision]);

  const save = async (updated: IngressRule[]) => {
    if (!snapshot || !ready) return;
    const last = updated.at(-1);
    if (!last || last.hostname || last.path) updated.push({ service: 'http_status:404' });
    setBusy(true);
    setActionError('');
    try {
      await scopedCloudflare(token, onUnauthorized, {
        scope: 'account', method: 'PUT', path, resource: snapshot.resource,
        expected_config: { config: snapshot.config },
        body: { config: { ...snapshot.config, ingress: updated } },
      });
      setEditor(null);
      setRevision(value => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (editor === null) return;
    const form = new FormData(event.currentTarget);
    const hostname = String(form.get('hostname')).trim().toLowerCase();
    const routePath = String(form.get('path')).trim();
    const service = String(form.get('service')).trim();
    if (!hostname || !service) {
      setActionError('请输入主机名和源站地址。');
      return;
    }
    if (rules.some((rule, index) => index !== editor && rule.hostname?.toLowerCase() === hostname && (rule.path ?? '') === routePath)) {
      setActionError('已存在相同主机名和路径的路由。');
      return;
    }
    const updated = [...rules];
    const rule: IngressRule = { ...(editor === 'new' ? {} : rules[editor]), hostname, service };
    if (routePath) rule.path = routePath;
    else delete rule.path;
    if (editor === 'new') {
      const insertion = updated.findIndex(item => !item.path && (
        !item.hostname || (!!routePath && item.hostname.toLowerCase() === hostname)
      ));
      updated.splice(insertion < 0 ? updated.length : insertion, 0, rule);
    } else {
      updated[editor] = rule;
    }
    void save(updated);
  };

  const current = typeof editor === 'number' ? rules[editor] : undefined;
  const publicRoutes = rules.filter(rule => rule.hostname);

  return <section className="glass-panel records-panel">
    <div className="records-toolbar">
      <div><button className="button button-secondary" onClick={onBack}>返回隧道</button> <strong>{tunnel.name} · 公开主机名路由</strong></div>
      <div className="cloud-actions">
        <button className="button button-secondary" disabled={busy || loading} onClick={() => { setEditor(null); setActionError(''); setRevision(value => value + 1); }}>刷新</button>
        <button className="button button-primary" disabled={!ready} onClick={() => { setEditor('new'); setActionError(''); }}>添加路由</button>
      </div>
    </div>
    <p className="cloud-feedback">发布域名需要在 DNS 页面配置指向 <code>{tunnel.id}.cfargotunnel.com</code> 的代理 CNAME。修改或删除路由后，可在 DNS 页面处理对应记录。</p>
    {loading && <p className="cloud-feedback" role="status">正在读取路由…</p>}
    {loadError && <p className="cloud-feedback" role="alert">{loadError}</p>}
    {actionError && editor === null && <p className="cloud-feedback" role="alert">{actionError}</p>}
    {snapshot && <div className="cloud-table-scroll"><table className="cloud-table">
      <thead><tr><th>主机名</th><th>路径</th><th>源站</th><th>操作</th></tr></thead>
      <tbody>{rules.map((rule, index) => rule.hostname && <tr key={index}>
        <td>{rule.hostname}</td><td>{rule.path || '所有路径'}</td><td>{rule.service}</td>
        <td><div className="cloud-actions">
          <button className="button button-secondary" disabled={!ready} onClick={() => { setActionError(''); setEditor(index); }}>编辑</button>
          <button className="button button-danger" disabled={!ready} onClick={async () => {
            if (await confirm({ title: '删除公开路由', description: `删除「${rule.hostname}${rule.path ?? ''}」后，匹配流量将不再转发到当前源站。`, confirmText: '删除路由' })) void save(rules.filter((_, i) => i !== index));
          }}>删除</button>
        </div></td>
      </tr>)}</tbody>
    </table></div>}
    {snapshot && !publicRoutes.length && <p className="cloud-feedback">暂无公开主机名路由</p>}
    <Modal open={editor !== null} title={current ? '编辑路由' : '添加路由'} onClose={() => { if (!busy) setEditor(null); }} footer={
      <button className="button button-primary" type="submit" form="tunnel-route-editor" disabled={!ready}>保存</button>
    }>
      {editor !== null && <form id="tunnel-route-editor" className="dns-editor-fields" onSubmit={submit}>
        <label>公开主机名<input required name="hostname" maxLength={255} defaultValue={current?.hostname} placeholder="app.example.com" /></label>
        <label>路径匹配（可选）<input name="path" defaultValue={current?.path} placeholder="/api" /></label>
        <label>源站服务<input required name="service" defaultValue={current?.service} placeholder="http://localhost:8080" /></label>
        {actionError && <p role="alert">{actionError}</p>}
      </form>}
    </Modal>
  </section>;
}
