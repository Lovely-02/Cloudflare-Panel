import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, Check, ChevronDown, ChevronRight, CircleAlert, Clock3, Cloud, Eye, EyeOff, Globe2, KeyRound, LoaderCircle, Network, RotateCcw, Save, Server, ShieldCheck } from 'lucide-react';
import type { DdnsStatus, SettingsResponse, SettingsPayload, ToastTone } from '../types';
import { configureCloudflare, fetchSettings, saveSettings } from '../lib/api';
import { FormField, FormMessage, Modal, PageHeading } from '../components/UI';

interface SettingsProps {
  adminToken: string;
  status: DdnsStatus | null;
  onUnauthorized: () => void;
  onSaved: () => void;
  onSetup: () => void;
  notify: (tone: ToastTone, title: string, description?: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}
interface FormState {
  host: string; port: string; interval_seconds: string; domains: string; trusted_proxies: string; ip_urls: string;
  cloudflare_token: string; clear_cloudflare_token: boolean; has_cloudflare_token: boolean;
  zone_id: string; webhook_url: string; clear_webhook_url: boolean; has_webhook_url: boolean; webhook_failure_threshold: string;
}
type SettingsTab = 'ddns' | 'network' | 'notifications';
type FieldErrors = Partial<Record<'domains' | 'zone_id' | 'interval_seconds' | 'host' | 'port' | 'ip_urls' | 'webhook_url' | 'webhook_failure_threshold', string>>;

export function Settings({ adminToken, status, onUnauthorized, onSaved, onSetup, notify, onDirtyChange }: SettingsProps) {
  const [form, setForm] = useState<FormState | null>(null);
  const [tab, setTab] = useState<SettingsTab>('ddns');
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showToken, setShowToken] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const savedAddress = useRef<{ host: string; port: number } | null>(null);
  const savedZone = useRef('');
  const initial = useRef('');
  const dirty = !!form && !!initial.current && snapshot(form) !== initial.current;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setForm(null); setLoadError(''); setError(''); setFieldErrors({});
    fetchSettings(adminToken, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(async response => {
      if (response.status === 401) { onUnauthorized(); return; }
      if (!response.ok) throw new Error('load');
      const saved = await response.json() as SettingsResponse;
      if (controller.signal.aborted) return;
      savedAddress.current = { host: saved.host, port: saved.port };
      savedZone.current = saved.zone_id.toLowerCase();
      const next = { ...saved, port: String(saved.port), interval_seconds: String(saved.interval_seconds), domains: saved.domains.join('\n'), ip_urls: saved.ip_urls.join('\n'), trusted_proxies: saved.trusted_proxies.join('\n'), cloudflare_token: '', clear_cloudflare_token: false, webhook_url: '', clear_webhook_url: false, webhook_failure_threshold: String(saved.webhook_failure_threshold) };
      initial.current = snapshot(next); setForm(next);
    }).catch(() => { if (!controller.signal.aborted) setLoadError('无法读取配置，请检查服务连接后重试。'); });
    return () => controller.abort();
  }, [adminToken, onUnauthorized, revision]);

  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = <K extends keyof FormState>(name: K, value: FormState[K]) => {
    setForm(current => current ? { ...current, [name]: value } : current);
    setError('');
    setFieldErrors(current => ({ ...current, [name]: undefined }));
  };
  const discard = () => {
    if (!initial.current) return;
    setForm(JSON.parse(initial.current) as FormState); setError(''); setFieldErrors({}); setShowToken(false);
    notify('info', '已放弃未保存的修改');
  };
  const validate = (value: FormState) => {
    const errors: FieldErrors = {};
    const domains = splitLines(value.domains);
    if (domains.length > 20) errors.domains = '最多可添加 20 个同步域名。';
    else if (domains.some(domain => domain.length > 253 || !domain.includes('.') || /\s/u.test(domain))) errors.domains = '请输入完整域名，例如 home.example.com，每行一个。';
    const interval = Number(value.interval_seconds);
    if (!Number.isInteger(interval) || interval < 60 || interval > 86400) errors.interval_seconds = '同步间隔需为 60–86400 之间的整数。';
    if (!value.host.trim()) errors.host = '请输入监听地址。';
    const port = Number(value.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) errors.port = '端口需为 1–65535 之间的整数。';
    if (value.zone_id.trim() && !/^[a-f0-9]{32}$/iu.test(value.zone_id.trim())) errors.zone_id = 'Zone ID 须为 32 位十六进制字符。';
    const sources = splitUrls(value.ip_urls);
    if (sources.length > 12) errors.ip_urls = '最多填写 12 个备用 IP 来源。';
    else if (sources.some(source => !isHttpsUrl(source))) errors.ip_urls = '每行填写一个有效的 HTTPS URL，且不能包含登录凭据或片段。';
    if (!value.clear_webhook_url && value.webhook_url.trim() && !isHttpsUrl(value.webhook_url.trim())) errors.webhook_url = '请输入有效的 HTTPS URL，且不能包含登录凭据或片段。';
    const threshold = Number(value.webhook_failure_threshold);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 4294967295) errors.webhook_failure_threshold = '请输入 1–4294967295 之间的整数。';
    return errors;
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || saving || !dirty) return;
    const errors = validate(form);
    if (Object.keys(errors).length) {
      setFieldErrors(errors); setError('部分配置需要修正，请检查标记的字段。');
      const field = Object.keys(errors)[0];
      setTab(field.startsWith('webhook_') ? 'notifications' : field === 'host' || field === 'port' ? 'network' : 'ddns');
      const target = field === 'interval_seconds' ? 'settings-interval' : `settings-${field.replaceAll('_', '-')}`;
      window.setTimeout(() => {
        const input = document.getElementById(target);
        input?.closest('details')?.setAttribute('open', '');
        input?.focus();
      }, 200);
      return;
    }
    setSaving(true); setError(''); setFieldErrors({});
    const newToken = form.clear_cloudflare_token ? '' : form.cloudflare_token.trim();
    const zoneId = form.zone_id.trim().toLowerCase();
    const payload: SettingsPayload = { host: form.host.trim(), port: Number(form.port), interval_seconds: Number(form.interval_seconds), domains: splitLines(form.domains), trusted_proxies: splitLines(form.trusted_proxies), ip_urls: splitUrls(form.ip_urls), cloudflare_token: newToken, clear_cloudflare_token: form.clear_cloudflare_token, zone_id: zoneId === savedZone.current ? undefined : zoneId, webhook_url: form.clear_webhook_url ? '' : form.webhook_url.trim(), clear_webhook_url: form.clear_webhook_url, webhook_failure_threshold: Number(form.webhook_failure_threshold) };
    try {
      const response = await saveSettings(adminToken, payload, AbortSignal.any([lifetime.current!.signal, AbortSignal.timeout(40000)]));
      if (response.status === 401) { onUnauthorized(); return; }
      if (!response.ok) { const failure = await response.json().catch(() => ({})) as { message?: string }; setError(failure.message || '配置保存失败，请检查输入后重试。'); return; }
      const next = { ...form, cloudflare_token: '', clear_cloudflare_token: false, has_cloudflare_token: !form.clear_cloudflare_token && (Boolean(newToken) || form.has_cloudflare_token), webhook_url: '', clear_webhook_url: false, has_webhook_url: !form.clear_webhook_url && (Boolean(payload.webhook_url) || form.has_webhook_url) };
      setForm(next); initial.current = snapshot(next);
      const addressChanged = savedAddress.current?.host !== payload.host || savedAddress.current.port !== payload.port;
      savedAddress.current = { host: payload.host, port: payload.port };
      if (addressChanged) { const address = payload.host.includes(':') ? `[${payload.host}]:${payload.port}` : `${payload.host}:${payload.port}`; notify('info', '服务地址已变更', `配置已生效，新地址为 ${address}。如面板断开，请使用新地址访问。`); }
      else { notify('success', '配置已保存', '所有更改已立即生效。'); setRevision(value => value + 1); onSaved(); }
    } catch { if (!lifetime.current?.signal.aborted) setError('未收到保存结果。输入已保留，请刷新页面确认配置状态后再重试。'); }
    finally { if (!lifetime.current?.signal.aborted) setSaving(false); }
  };

  return <main className="page settings-page">
    <PageHeading title="服务设置" description="管理 DDNS、Cloudflare、网络访问和通知。" actions={dirty ? <span className="unsaved-badge"><i />有未保存的更改</span> : status?.cloudflare_configured ? <span className="configured-badge"><Check size={14} />配置已同步</span> : undefined} />
    <div className="settings-layout">
      <aside className="panel settings-nav" aria-label="设置分类">
        <span className="settings-nav-label">设置分类</span>
        <button type="button" className={tab === 'ddns' ? 'active' : ''} onClick={() => setTab('ddns')} aria-pressed={tab === 'ddns'}><span><Cloud size={18} /></span><div><strong>DDNS 与 Cloudflare</strong><small>域名、凭据与同步策略</small></div><ChevronRight size={15} /></button>
        <button type="button" className={tab === 'network' ? 'active' : ''} onClick={() => setTab('network')} aria-pressed={tab === 'network'}><span><Network size={18} /></span><div><strong>网络访问</strong><small>监听地址与受信代理</small></div><ChevronRight size={15} /></button>
        <button type="button" className={tab === 'notifications' ? 'active' : ''} onClick={() => setTab('notifications')} aria-pressed={tab === 'notifications'}><span><Bell size={18} /></span><div><strong>同步通知</strong><small>Webhook 与失败阈值</small></div><ChevronRight size={15} /></button>
        <div className="settings-nav-info"><ShieldCheck size={18} /><strong>配置即时生效</strong><p>保存后服务会应用配置。管理员密钥可在「安全」页更换。</p></div>
      </aside>
      <section className="panel settings-content">
        {loadError ? <div className="settings-load-error"><CircleAlert size={25} /><h2>配置读取失败</h2><p>{loadError}</p><button className="button button-secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div> : !form ? <div className="records-loading"><span className="loader-orbit" /><strong>正在读取服务配置</strong><p>请稍候…</p></div> : <form id="settings-form" onSubmit={save} noValidate>
          {error && <FormMessage>{error}</FormMessage>}
          <AnimatePresence mode="wait" initial={false}>
            {tab === 'ddns' ? <motion.div key="ddns" className="settings-section" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
              <header className="settings-section-head"><span><Cloud size={20} /></span><div><h2>DDNS 与 Cloudflare</h2><p>指定需要动态解析的域名，以及用于更新的 API 凭据。</p></div>{!status?.cloudflare_configured && <button type="button" className="text-button" onClick={onSetup}>使用配置向导<ChevronRight size={14} /></button>}</header>
              <div className="form-grid">
                <FormField label="同步域名" htmlFor="settings-domains" hint={`${splitLines(form.domains).length} / 20 个域名，每行填写一个完整域名`} error={fieldErrors.domains} required full><textarea id="settings-domains" value={form.domains} onChange={event => update('domains', event.target.value)} rows={5} placeholder={'home.example.com\nnas.example.com'} spellCheck={false} aria-invalid={!!fieldErrors.domains} /></FormField>
                <FormField label="Cloudflare API Token" htmlFor="settings-token" hint={form.has_cloudflare_token ? '已安全保存；留空表示继续使用现有 Token' : '需要 Zone 读取与 DNS 编辑权限；管理隧道还需 Tunnel 编辑权限'} full><div className="input-with-icon"><KeyRound size={17} /><input id="settings-token" type={showToken ? 'text' : 'password'} value={form.cloudflare_token} onChange={event => update('cloudflare_token', event.target.value)} disabled={form.clear_cloudflare_token || saving} autoComplete="new-password" maxLength={256} placeholder={form.has_cloudflare_token ? '留空以保留现有 Token' : '输入 API Token'} /><button type="button" onClick={() => setShowToken(value => !value)} aria-label={showToken ? '隐藏 Token' : '显示 Token'}>{showToken ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></FormField>
                {form.has_cloudflare_token && <label className={`danger-zone-inline full ${form.clear_cloudflare_token ? 'selected' : ''}`}><input type="checkbox" checked={form.clear_cloudflare_token} onChange={event => update('clear_cloudflare_token', event.target.checked)} /><span><strong>移除已保存的 Token</strong><small>勾选并保存后，Cloudflare 连接和自动 DNS 更新将停止。</small></span></label>}
                <FormField label="Cloudflare Zone ID" htmlFor="settings-zone-id" hint="留空时根据同步域名自动识别；手动填写时须与同步域名所属的 Zone 一致" error={fieldErrors.zone_id} full><input id="settings-zone-id" value={form.zone_id} onChange={event => update('zone_id', event.target.value)} spellCheck={false} maxLength={32} aria-invalid={!!fieldErrors.zone_id} /></FormField>
                <FormField label="同步间隔" htmlFor="settings-interval" hint="公网 IP 的自动检测周期，60–86400 秒" error={fieldErrors.interval_seconds} required><div className="input-suffix"><Clock3 size={16} /><input id="settings-interval" type="number" min={60} max={86400} step={60} required value={form.interval_seconds} onChange={event => update('interval_seconds', event.target.value)} aria-invalid={!!fieldErrors.interval_seconds} /><span>秒</span></div></FormField>
                <div className="field"><label>快捷设置</label><div className="interval-options">{[300, 900, 3600, 21600].map(value => <button type="button" key={value} className={form.interval_seconds === String(value) ? 'active' : ''} aria-pressed={form.interval_seconds === String(value)} onClick={() => update('interval_seconds', String(value))}>{value < 3600 ? `${value / 60} 分钟` : `${value / 3600} 小时`}</button>)}</div><small>推荐 5–15 分钟，避免过于频繁地请求公网服务</small></div>
                <details className="advanced-fields full"><summary><span><Globe2 size={16} />公网 IP 来源</span><ChevronDown size={16} /></summary><FormField label="备用 IP 查询地址" htmlFor="settings-ip-urls" hint="首选来源失败时按顺序尝试。每行一个 HTTPS URL，可留空" error={fieldErrors.ip_urls} full><textarea id="settings-ip-urls" value={form.ip_urls} onChange={event => update('ip_urls', event.target.value)} rows={4} spellCheck={false} aria-invalid={!!fieldErrors.ip_urls} /></FormField></details>
              </div>
            </motion.div> : tab === 'network' ? <motion.div key="network" className="settings-section" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
              <header className="settings-section-head"><span><Network size={20} /></span><div><h2>网络访问</h2><p>设置面板监听地址与反向代理信任边界。</p></div></header>
              <div className="network-warning"><ShieldCheck size={18} /><p>修改监听地址、端口或受信代理可能断开当前面板。保存前请确认新地址仍可访问。</p></div>
              <div className="form-grid"><FormField label="监听地址" htmlFor="settings-host" hint="127.0.0.1 仅允许本机访问；0.0.0.0 会监听所有网卡" error={fieldErrors.host} required><div className="input-with-icon"><Server size={16} /><input id="settings-host" required value={form.host} onChange={event => update('host', event.target.value)} spellCheck={false} aria-invalid={!!fieldErrors.host} /></div></FormField><FormField label="监听端口" htmlFor="settings-port" hint="允许范围 1–65535" error={fieldErrors.port} required><input id="settings-port" type="number" min={1} max={65535} required value={form.port} onChange={event => update('port', event.target.value)} aria-invalid={!!fieldErrors.port} /></FormField><FormField label="受信代理" htmlFor="settings-proxies" hint="每行一个 IP 或 CIDR，仅添加实际使用的反向代理" full><textarea id="settings-proxies" value={form.trusted_proxies} onChange={event => update('trusted_proxies', event.target.value)} rows={5} placeholder={'127.0.0.1\n10.0.0.0/8'} spellCheck={false} /></FormField></div>
              <div className="network-preview"><span className="panel-icon"><Globe2 size={18} /></span><div><span>保存后的访问端点</span><strong>{form.host.includes(':') ? `[${form.host}]` : form.host}<b>:</b>{form.port}</strong></div></div>
            </motion.div> : <motion.div key="notifications" className="settings-section" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
              <header className="settings-section-head"><span><Bell size={20} /></span><div><h2>同步通知</h2><p>连续失败达到阈值时发送告警，同步恢复后再发送一次通知。</p></div></header>
              <div className="form-grid">
                <FormField label="Webhook 地址" htmlFor="settings-webhook-url" hint={form.has_webhook_url ? '已配置地址。留空可保留，填写新地址可替换' : '填写接收 JSON 请求的 HTTPS 地址，留空时关闭通知'} error={fieldErrors.webhook_url} full><input id="settings-webhook-url" type="password" value={form.webhook_url} onChange={event => update('webhook_url', event.target.value)} disabled={form.clear_webhook_url || saving} autoComplete="new-password" spellCheck={false} aria-invalid={!!fieldErrors.webhook_url} /></FormField>
                {form.has_webhook_url && <label className={`danger-zone-inline full ${form.clear_webhook_url ? 'selected' : ''}`}><input type="checkbox" checked={form.clear_webhook_url} onChange={event => update('clear_webhook_url', event.target.checked)} /><span><strong>移除 Webhook 地址</strong><small>保存后关闭同步通知。</small></span></label>}
                <FormField label="连续失败阈值" htmlFor="settings-webhook-failure-threshold" hint="达到此次数时发送告警，默认 3 次" error={fieldErrors.webhook_failure_threshold} required><input id="settings-webhook-failure-threshold" type="number" min={1} max={4294967295} step={1} value={form.webhook_failure_threshold} onChange={event => update('webhook_failure_threshold', event.target.value)} aria-invalid={!!fieldErrors.webhook_failure_threshold} /></FormField>
              </div>
            </motion.div>}
          </AnimatePresence>
          <footer className="settings-form-footer"><div><span className={dirty ? 'dirty-dot' : 'saved-dot'} />{saving ? '正在保存配置…' : dirty ? '更改尚未应用' : '所有更改均已保存'}</div><div><button type="button" className="button button-quiet" onClick={discard} disabled={!dirty || saving}><RotateCcw size={16} />放弃修改</button><button type="submit" className="button button-primary" disabled={!dirty || saving}>{saving ? <LoaderCircle className="spin" size={17} /> : <Save size={16} />}{saving ? '正在保存…' : '保存并应用'}</button></div></footer>
        </form>}
      </section>
    </div>
  </main>;
}
function snapshot(value: FormState) { return JSON.stringify(value); }
function splitLines(value: string) { return value.split(/[\s,，]+/u).map(item => item.trim()).filter(Boolean); }
function splitUrls(value: string) { return value.split(/\r?\n/u).map(item => item.trim()).filter(Boolean); }
function isHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !value.includes('#');
  } catch { return false; }
}

interface SetupProps { open: boolean; onClose: () => void; adminToken: string; status: DdnsStatus | null; onSaved: () => void; onUnauthorized: () => void }
export function CloudflareSetup({ open, onClose, adminToken, status, onSaved, onUnauthorized }: SetupProps) {
  const [domains, setDomains] = useState('');
  const [token, setToken] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDomains(status?.records.map(record => record.name).join('\n') ?? ''); setToken(''); setError(''); setVisible(false); } }, [open]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const list = splitLines(domains);
    if (!list.length || list.length > 20 || list.some(domain => !domain.includes('.') || domain.length > 253)) { setError('请填写 1–20 个完整域名，例如 home.example.com。'); return; }
    if (!token.trim()) { setError('请输入 Cloudflare API Token。'); return; }
    setBusy(true); setError('');
    try {
      const response = await configureCloudflare(adminToken, list, token.trim());
      if (response.ok || response.status === 409) { setToken(''); onSaved(); onClose(); }
      else if (response.status === 401) onUnauthorized();
      else setError(({ 400: '请检查域名或 Cloudflare Token 的格式。', 422: '无法访问目标 Cloudflare Zone，请检查域名和 Token 权限。', 504: '查询 Cloudflare 超时，请稍后重试。' } as Record<number, string>)[response.status] || '无法保存 Token，请检查服务日志和配置目录权限。');
    } catch { setError('连接失败，输入已保留，请稍后重试。'); }
    finally { setBusy(false); }
  };
  return <Modal open={open} onClose={() => { if (!busy) onClose(); }} title="连接 Cloudflare" description="验证凭据并开启动态 DNS。保存后服务会立即开始第一次检测。" className="setup-modal" footer={<><button type="button" className="button button-quiet" onClick={onClose} disabled={busy}>取消</button><button type="submit" form="cloudflare-setup-form" className="button button-primary" disabled={busy || !domains.trim() || !token.trim()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Cloud size={17} />}{busy ? '正在验证…' : '保存并开始同步'}</button></>}>
    <form id="cloudflare-setup-form" className="setup-form" onSubmit={submit} noValidate>
      <FormField label="同步域名" htmlFor="setup-domains" hint="每行一个完整域名，最多 20 个" required><textarea id="setup-domains" rows={4} value={domains} onChange={event => { setDomains(event.target.value); setError(''); }} placeholder={'home.example.com\nnas.example.com'} spellCheck={false} disabled={busy} /></FormField>
      <FormField label="Cloudflare API Token" htmlFor="setup-token" hint="需要目标 Zone 的读取权限与 DNS 编辑权限" required><div className="input-with-icon"><KeyRound size={17} /><input id="setup-token" type={visible ? 'text' : 'password'} value={token} onChange={event => { setToken(event.target.value); setError(''); }} autoComplete="new-password" maxLength={256} placeholder="输入 API Token" disabled={busy} /><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? '隐藏 Token' : '显示 Token'}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></FormField>
      {error && <FormMessage>{error}</FormMessage>}
      <div className="setup-security"><ShieldCheck size={17} /><div><strong>凭据将使用本地密钥加密存储</strong><span>Token 仅用于请求 Cloudflare API，保存后不会在面板中回显。</span></div></div>
    </form>
  </Modal>;
}
