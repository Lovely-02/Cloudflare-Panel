import { useState } from 'react';
import type { FormEvent } from 'react';
import { authHeaders } from '../lib/api';
import { useConfirm } from '../components/UI';

type Scope = 'zone' | 'account';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Preset {
  label: string;
  scope: Scope;
  path: string;
  method?: Method;
  body?: object;
}

const presets: Preset[] = [
  { label: 'Zone 概览', scope: 'zone', path: '' },
  { label: 'SSL/TLS 模式', scope: 'zone', path: 'settings/ssl' },
  { label: '始终使用 HTTPS', scope: 'zone', path: 'settings/always_use_https' },
  { label: '证书包', scope: 'zone', path: 'ssl/certificate_packs' },
  { label: '缓存规则', scope: 'zone', path: 'rulesets/phases/http_request_cache_settings/entrypoint' },
  { label: '按 URL 清理缓存', scope: 'zone', path: 'purge_cache', method: 'POST', body: { files: [] } },
  { label: 'WAF 自定义规则', scope: 'zone', path: 'rulesets/phases/http_request_firewall_custom/entrypoint' },
  { label: 'WAF 托管规则', scope: 'zone', path: 'rulesets/phases/http_request_firewall_managed/entrypoint' },
  { label: '速率限制规则', scope: 'zone', path: 'rulesets/phases/http_ratelimit/entrypoint' },
  { label: '单条重定向规则', scope: 'zone', path: 'rulesets/phases/http_request_dynamic_redirect/entrypoint' },
  { label: '批量重定向规则', scope: 'account', path: 'rulesets/phases/http_request_redirect/entrypoint' },
  { label: 'Transform Rules', scope: 'zone', path: 'rulesets/phases/http_request_transform/entrypoint' },
  { label: 'Workers 脚本列表', scope: 'account', path: 'workers/scripts' },
  { label: 'Workers 路由', scope: 'zone', path: 'workers/routes' },
  { label: 'Zero Trust Access 应用', scope: 'account', path: 'access/apps' },
  { label: '负载均衡', scope: 'zone', path: 'load_balancers' },
];

export interface ApiTarget {
  scope: Scope;
  path: string;
}

interface ApiResponse {
  status: number;
  body: unknown;
}

export function CloudflareConsole({ token, initial, onUnauthorized }: {
  token: string;
  initial: ApiTarget | null;
  onUnauthorized: () => void;
}) {
  const confirm = useConfirm();
  const [scope, setScope] = useState<Scope>(initial?.scope ?? 'zone');
  const [method, setMethod] = useState<Method>('GET');
  const [path, setPath] = useState(initial?.path ?? '');
  const [body, setBody] = useState('');
  const [result, setResult] = useState<ApiResponse | null>(null);
  const [loadedTarget, setLoadedTarget] = useState<{ scope: Scope; path: string; method: Method } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = path.trim();

  const applyPreset = (preset: Preset) => {
    setScope(preset.scope);
    setMethod(preset.method ?? 'GET');
    setPath(preset.path);
    setBody(preset.body ? JSON.stringify(preset.body, null, 2) : '');
    setResult(null);
    setLoadedTarget(null);
    setError('');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    let payload: unknown;
    if (method !== 'GET' && body.trim()) {
      try {
        payload = JSON.parse(body);
      } catch {
        setError('请求体必须是有效的 JSON。');
        return;
      }
    }
    if (method !== 'GET' && !await confirm({ title: `执行 ${method} 请求`, description: `将向 Cloudflare 当前${scope === 'zone' ? ' Zone' : '账户'}的 /${endpoint || '根资源'} 发送变更请求。请确认路径和请求体无误。`, confirmText: `执行 ${method}` })) return;
    setBusy(true);
    setResult(null);
    setLoadedTarget(null);
    try {
      const response = await fetch('/api/cloudflare/request', {
        method: 'POST',
        headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ scope, method, path: endpoint, body: payload }),
      });
      if (response.status === 401) { onUnauthorized(); return; }
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.status !== 'number') {
        throw new Error(data?.error ?? `面板请求失败（HTTP ${response.status}）`);
      }
      setResult(data);
      setLoadedTarget({ scope, path: endpoint, method });
    } catch (error) {
      setError(error instanceof Error ? error.message : '请求失败');
    } finally {
      setBusy(false);
    }
  };

  const matchingRead = loadedTarget?.scope === scope && loadedTarget.path === endpoint && loadedTarget.method === 'GET';
  const returnedRecord = matchingRead && result && result.status >= 200 && result.status < 300
    ? (result.body as { result?: { config?: unknown; value?: unknown } } | null)?.result : null;
  const isTunnelConfig = scope === 'account' && /^cfd_tunnel\/[^/]+\/configurations$/u.test(endpoint);
  const editableConfig = isTunnelConfig && matchingRead && result
    && ((result.status >= 200 && result.status < 300) || result.status === 404)
    ? returnedRecord?.config ?? { ingress: [{ service: 'http_status:404' }] } : null;
  const editableSetting = scope === 'zone' && /^settings\/[^/?]+$/u.test(endpoint) && returnedRecord?.value !== undefined;

  return <section className="glass-panel records-panel">
    <div className="cloud-options">
      <label>常用接口 <select defaultValue="" disabled={busy} onChange={event => {
        const preset = presets[Number(event.target.value)];
        if (event.target.value && preset) applyPreset(preset);
        event.target.value = '';
      }}><option value="">选择接口</option>{presets.map((preset, index) => <option value={index} key={preset.label}>{preset.label}</option>)}</select></label>
    </div>
    <form className="modal-body dns-editor-fields" onSubmit={submit}>
      <label>资源<select value={scope} disabled={busy} onChange={event => setScope(event.target.value as Scope)}><option value="zone">当前 Zone</option><option value="account">当前 Zone 所属账户</option></select></label>
      <label>方法<select value={method} disabled={busy} onChange={event => setMethod(event.target.value as Method)}>{(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map(item => <option key={item}>{item}</option>)}</select></label>
      <label className="field-full">API 相对路径<input value={path} disabled={busy} maxLength={4096} onChange={event => setPath(event.target.value)} placeholder="rulesets?per_page=20" spellCheck={false} /></label>
      {method !== 'GET' && <label>JSON 请求体<textarea rows={8} value={body} disabled={busy} onChange={event => setBody(event.target.value)} spellCheck={false} /></label>}
      {isTunnelConfig && <p>隧道配置包含公开主机名、路径和源站地址。保存会替换整份配置。发布域名时，在 DNS 页添加指向 <code>{endpoint.split('/')[1]}.cfargotunnel.com</code> 的代理 CNAME。</p>}
      <div className="cloud-actions">
        <button className="button button-primary" disabled={busy}>{busy ? '请求中…' : `发送 ${method} 请求`}</button>
        {!!editableConfig && <button type="button" className="button button-secondary" onClick={() => {
          setMethod('PUT');
          setBody(JSON.stringify({ config: editableConfig }, null, 2));
        }}>编辑隧道配置</button>}
        {editableSetting && <button type="button" className="button button-secondary" onClick={() => {
          setMethod('PATCH');
          setBody(JSON.stringify({ value: returnedRecord?.value }, null, 2));
        }}>编辑设置</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {result && <label>Cloudflare 响应 · HTTP {result.status}<textarea readOnly rows={12} value={typeof result.body === 'string' ? result.body : JSON.stringify(result.body, null, 2)} spellCheck={false} /></label>}
    </form>
  </section>;
}
