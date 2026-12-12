import '../styles/resources.css';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { useResource } from '../hooks/useResource';
import { authHeaders } from '../lib/api';
import { Modal, StatusPill, useConfirm } from '../components/UI';

interface Tunnel {
  id: string;
  name: string;
  status?: string;
  config_src?: string;
}

interface TunnelList {
  account: string;
  tunnels: Tunnel[];
}

const statusLabels: Record<string, string> = {
  healthy: '已连接',
  degraded: '连接异常',
  down: '已断开',
  inactive: '未连接',
};

const statusTone = (status?: string) => {
  if (status === 'healthy') return 'healthy';
  if (status === 'degraded') return 'warning';
  if (status === 'down') return 'offline';
  return 'idle';
};

export function Tunnels({
  token,
  onUnauthorized,
  onConfigure,
}: {
  token: string;
  onUnauthorized: () => void;
  onConfigure: (tunnel: { id: string; name: string }, mode: 'public' | 'private') => void;
}) {
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [command, setCommand] = useState<{ name: string; text: string } | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const response = await fetch('/api/tunnels', {
        headers: authHeaders(token),
        cache: 'no-store',
        signal,
      });
      if (response.status === 401 && !signal.aborted) onUnauthorized();
      const data = (await readResponse(response)) as TunnelList | null;
      if (!data || !Array.isArray(data.tunnels)) throw new Error('隧道列表响应无效');
      return data;
    },
    [token, onUnauthorized],
  );
  const {
    data: list,
    ready,
    loading,
    busy,
    loadError,
    actionError,
    notice,
    reload,
    perform,
  } = useResource(load);

  const request = async (path: string, method: string, body?: object) => {
    const query = new URLSearchParams({ account: list?.account ?? '' });
    const response = await fetch(`/api/tunnels${path}?${query}`, {
      method,
      cache: 'no-store',
      headers: { ...authHeaders(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) onUnauthorized();
    return readResponse(response);
  };

  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    void perform(async () => {
      await request('', 'POST', { name: name.trim() });
      setName('');
      return `已创建隧道 ${name.trim()}`;
    }, 'always');
  };

  const remove = async (tunnel: Tunnel) => {
    if (
      !(await confirm({
        title: '永久删除隧道',
        description: `删除「${tunnel.name}」后，使用此隧道的域名将无法访问。DNS 记录可在 DNS 页面单独管理。`,
        confirmText: '永久删除',
      }))
    )
      return;
    void perform(async () => {
      await request(`/${encodeURIComponent(tunnel.id)}`, 'DELETE');
      return `已删除隧道 ${tunnel.name}`;
    }, 'always');
  };

  const showCommand = (tunnel: Tunnel) =>
    void perform(async () => {
      const connector = await request(`/${encodeURIComponent(tunnel.id)}/token`, 'POST');
      if (typeof connector !== 'string' || !/^[a-zA-Z0-9_+./=-]+$/u.test(connector)) {
        throw new Error('Cloudflare 返回的连接器令牌格式无效');
      }
      setCommand({ name: tunnel.name, text: `cloudflared tunnel run --token '${connector}'` });
    }, 'never');

  return (
    <section className="panel records-panel">
      <form className="records-toolbar" onSubmit={create}>
        <div className="search-field">
          <input
            aria-label="隧道名称"
            placeholder="新隧道名称"
            value={name}
            required
            maxLength={255}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="cloud-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || loading}
            onClick={() => {
              setCommand(null);
              reload();
            }}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          <button className="button button-primary" disabled={!ready || !name.trim()}>
            <Plus size={16} />
            创建隧道
          </button>
        </div>
      </form>
      {loadError && (
        <p className="cloud-feedback" role="alert">
          {loadError}。请检查 Token 的 Zone 读取和账户级 Cloudflare Tunnel 权限。
        </p>
      )}
      {actionError && (
        <p className="cloud-feedback" role="alert">
          {actionError}
        </p>
      )}
      {(busy || loading || notice) && (
        <p className="cloud-feedback" role="status">
          {busy ? '正在提交请求…' : loading ? '正在读取隧道…' : notice}
        </p>
      )}
      {list && (
        <>
          <div className="cloud-table-scroll">
            <table className="cloud-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>连接状态</th>
                  <th>管理方式</th>
                  <th>隧道 ID</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {list.tunnels.map((tunnel) => {
                  const connected = tunnel.status === 'healthy' || tunnel.status === 'degraded';
                  return (
                    <tr key={tunnel.id}>
                      <td data-label="名称">
                        <strong>{tunnel.name}</strong>
                      </td>
                      <td data-label="连接状态">
                        <StatusPill
                          tone={statusTone(tunnel.status)}
                          label={statusLabels[tunnel.status ?? ''] ?? '未知'}
                        />
                      </td>
                      <td data-label="管理方式">
                        <span
                          className={`dns-type-badge ${tunnel.config_src === 'cloudflare' ? 'tone-orange' : 'tone-neutral'}`}
                        >
                          {tunnel.config_src === 'local'
                            ? '本地'
                            : tunnel.config_src === 'cloudflare'
                              ? 'Cloudflare'
                              : '—'}
                        </span>
                      </td>
                      <td data-label="隧道 ID" className="mono">
                        {tunnel.id}
                      </td>
                      <td data-label="操作">
                        <div className="cloud-actions">
                          {tunnel.config_src === 'cloudflare' && (
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={!ready}
                              onClick={() => onConfigure(tunnel, 'public')}
                            >
                              公开路由
                            </button>
                          )}
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={!ready}
                            onClick={() => onConfigure(tunnel, 'private')}
                          >
                            私网路由
                          </button>
                          {tunnel.config_src !== 'local' && (
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={!ready}
                              onClick={() => showCommand(tunnel)}
                            >
                              连接命令
                            </button>
                          )}
                          <button
                            type="button"
                            className="button button-danger"
                            disabled={!ready || connected}
                            onClick={() => remove(tunnel)}
                          >
                            删除
                          </button>
                          {connected && <small>删除前请断开连接器</small>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!list.tunnels.length && <p className="cloud-feedback">此账户暂无隧道</p>}
          <footer className="records-panel-footer">
            <span>{list.tunnels.length} 个隧道</span>
          </footer>
        </>
      )}
      <Modal
        open={!!command}
        onClose={() => setCommand(null)}
        title={command ? `连接隧道 ${command.name}` : '连接隧道'}
        footer={
          <button className="button button-secondary" onClick={() => setCommand(null)}>
            关闭
          </button>
        }
      >
        {command && (
          <div className="dns-editor-fields">
            <label>
              在已安装 cloudflared 的源站运行
              <textarea
                readOnly
                rows={5}
                value={command.text}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <p>命令包含连接器令牌，请妥善保管。</p>
          </div>
        )}
      </Modal>
    </section>
  );
}

async function readResponse(response: Response): Promise<unknown> {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `请求失败（${response.status}）`);
  return data;
}
