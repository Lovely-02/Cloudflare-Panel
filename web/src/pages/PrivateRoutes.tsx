import '../styles/resources.css';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { useResource } from '../hooks/useResource';
import { Modal, useConfirm } from '../components/UI';
import { listScopedCloudflare, scopedCloudflare } from '../lib/api';

interface PrivateRoute {
  id: string;
  network: string;
  tunnel_id: string;
  comment?: string;
  virtual_network_id?: string;
  virtual_network_name?: string;
}

interface VirtualNetwork {
  id: string;
  name: string;
  is_default_network: boolean;
}

export function PrivateRoutes({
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
  const [editor, setEditor] = useState<PrivateRoute | 'new' | null>(null);
  const current = editor && editor !== 'new' ? editor : null;

  const load = useCallback(
    async (signal: AbortSignal) => {
      const { records, resource } = await listScopedCloudflare<PrivateRoute>(
        token,
        onUnauthorized,
        {
          scope: 'account',
          path: `teamnet/routes?is_deleted=false&tunnel_id=${encodeURIComponent(tunnel.id)}`,
        },
        signal,
      );
      const { records: networks } = await listScopedCloudflare<VirtualNetwork>(
        token,
        onUnauthorized,
        {
          scope: 'account',
          path: 'teamnet/virtual_networks?is_deleted=false',
          resource,
        },
        signal,
      );
      return { resource, routes: records.filter((route) => route.tunnel_id === tunnel.id), networks };
    },
    [token, onUnauthorized, tunnel.id],
  );
  const { data, ready, loading, busy, loadError, actionError, setActionError, reload, perform } =
    useResource(load);

  const mutate = (method: 'POST' | 'PATCH' | 'DELETE', id?: string, body?: object) => {
    if (!data) return;
    return perform(async () => {
      await scopedCloudflare(token, onUnauthorized, {
        scope: 'account',
        method,
        resource: data.resource,
        path: id ? `teamnet/routes/${id}` : 'teamnet/routes',
        body,
      });
      setEditor(null);
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const network = String(form.get('cidr') ?? '').trim();
    if (!/^.+\/\d{1,3}$/u.test(network)) {
      setActionError('请输入 IPv4 或 IPv6 CIDR，例如 192.168.1.0/24。');
      return;
    }
    const virtualNetwork = String(form.get('virtual_network') ?? '');
    void mutate(current ? 'PATCH' : 'POST', current?.id, {
      network,
      comment: String(form.get('comment') ?? '').trim(),
      ...(current ? {} : { tunnel_id: tunnel.id }),
      ...(virtualNetwork ? { virtual_network_id: virtualNetwork } : {}),
    });
  };

  const open = (item: PrivateRoute | 'new') => {
    setActionError('');
    setEditor(item);
  };

  return (
    <section className="panel records-panel">
      <div className="records-toolbar">
        <div>
          <button className="button button-secondary" onClick={onBack}>
            返回隧道
          </button>{' '}
          <strong>{tunnel.name} · 私网路由</strong>
        </div>
        <div className="cloud-actions">
          <button className="button button-secondary" disabled={loading || busy} onClick={reload}>
            刷新
          </button>
          <button className="button button-primary" disabled={!ready} onClick={() => open('new')}>
            添加私网路由
          </button>
        </div>
      </div>
      {loading && (
        <p className="cloud-feedback" role="status">
          正在读取私网路由…
        </p>
      )}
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
      {!!data?.routes.length && (
        <div className="cloud-table-scroll">
          <table className="cloud-table">
            <thead>
              <tr>
                <th>CIDR</th>
                <th>虚拟网络</th>
                <th>备注</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.routes.map((route) => (
                <tr key={route.id}>
                  <td data-label="CIDR">{route.network}</td>
                  <td data-label="虚拟网络">
                    {route.virtual_network_name ?? route.virtual_network_id ?? '默认'}
                  </td>
                  <td data-label="备注">{route.comment || '—'}</td>
                  <td data-label="操作">
                    <div className="cloud-actions">
                      <button
                        className="button button-secondary"
                        disabled={!ready}
                        onClick={() => open(route)}
                      >
                        编辑
                      </button>
                      <button
                        className="button button-danger"
                        disabled={!ready}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: '删除私网路由',
                              description: `删除 ${route.network} 后，该网段将不再通过此隧道发布。`,
                              confirmText: '删除路由',
                            })
                          )
                            void mutate('DELETE', route.id);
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
      )}
      {data && !data.routes.length && <p className="cloud-feedback">暂无私网路由</p>}
      <Modal
        open={!!editor}
        title={current ? '编辑私网路由' : '添加私网路由'}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
        footer={
          <button
            className="button button-primary"
            type="submit"
            form="private-route-editor"
            disabled={!ready}
          >
            保存
          </button>
        }
      >
        {editor && (
          <form id="private-route-editor" className="dns-editor-fields" onSubmit={submit}>
            <label>
              CIDR
              <input name="cidr" required defaultValue={current?.network} placeholder="192.168.1.0/24" />
            </label>
            <label>
              虚拟网络
              <select
                name="virtual_network"
                defaultValue={
                  current?.virtual_network_id ??
                  data?.networks.find((network) => network.is_default_network)?.id ??
                  ''
                }
              >
                <option value="">{current ? '保留当前虚拟网络' : '账户默认虚拟网络'}</option>
                {current?.virtual_network_id &&
                  !data?.networks.some((network) => network.id === current.virtual_network_id) && (
                    <option value={current.virtual_network_id}>
                      {current.virtual_network_name ?? current.virtual_network_id}
                    </option>
                  )}
                {data?.networks.map((network) => (
                  <option key={network.id} value={network.id}>
                    {network.name}
                    {network.is_default_network ? '（默认）' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              备注
              <input name="comment" maxLength={100} defaultValue={current?.comment} />
            </label>
            {actionError && <p role="alert">{actionError}</p>}
          </form>
        )}
      </Modal>
    </section>
  );
}
