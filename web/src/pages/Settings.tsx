import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronRight, CircleAlert, Clock3, Cloud, Eye, EyeOff, Globe2, KeyRound, LoaderCircle, LockKeyhole, Network, Save, Server, ShieldCheck, Trash2 } from 'lucide-react';
import type { DdnsStatus, SettingsResponse, SettingsPayload, ToastTone } from '../types';
import { configureCloudflare, fetchSettings, saveSettings } from '../lib/api';
import { Modal, PageHeading } from '../components/UI';

interface SettingsProps {
  adminToken: string;
  status: DdnsStatus | null;
  onUnauthorized: () => void;
  onSaved: () => void;
  onSetup: () => void;
  notify: (tone: ToastTone, title: string, description?: string) => void;
}

interface FormState {
  host: string; port: string; interval_seconds: string; domains: string; trusted_proxies: string; ip_urls: string;
  cloudflare_token: string; clear_cloudflare_token: boolean; has_cloudflare_token: boolean;
}

export function Settings({ adminToken, status, onUnauthorized, onSaved, onSetup, notify }: SettingsProps) {
  const [form, setForm] = useState<FormState | null>(null);
  const [tab, setTab] = useState<'ddns' | 'network'>('ddns');
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showToken, setShowToken] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const savedAddress = useRef<{ host: string; port: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setForm(null); setLoadError('');
    fetchSettings(adminToken, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(async response => {
      if (response.status === 401) { onUnauthorized(); return; }
      if (!response.ok) throw new Error('load');
      const saved = await response.json() as SettingsResponse;
      if (controller.signal.aborted) return;
      savedAddress.current = { host: saved.host, port: saved.port };
      setForm({ ...saved, port: String(saved.port), interval_seconds: String(saved.interval_seconds), domains: saved.domains.join('\n'), ip_urls: saved.ip_urls.join('\n'), trusted_proxies: saved.trusted_proxies.join('\n'), cloudflare_token: '', clear_cloudflare_token: false });
    }).catch(() => { if (!controller.signal.aborted) setLoadError('无法读取配置，请检查服务连接后重试。'); });
    return () => controller.abort();
  }, [adminToken, onUnauthorized]);

  const update = (name: keyof FormState, value: string | boolean) => { setForm(current => current ? { ...current, [name]: value } : current); setError(''); };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || saving) return;
    setSaving(true); setError('');
    const newToken = form.clear_cloudflare_token ? '' : form.cloudflare_token.trim();
    const payload: SettingsPayload = { host: form.host.trim(), port: Number(form.port), interval_seconds: Number(form.interval_seconds), domains: splitLines(form.domains), trusted_proxies: splitLines(form.trusted_proxies), ip_urls: splitLines(form.ip_urls), cloudflare_token: newToken, clear_cloudflare_token: form.clear_cloudflare_token };
    try {
      const response = await saveSettings(adminToken, payload, AbortSignal.any([lifetime.current!.signal, AbortSignal.timeout(40000)]));
      if (response.status === 401) { onUnauthorized(); return; }
      if (!response.ok) { const failure = await response.json().catch(() => ({})) as { message?: string }; setError(failure.message || '配置保存失败，请检查输入后重试。'); return; }
      setForm(current => current ? { ...current, cloudflare_token: '', clear_cloudflare_token: false, has_cloudflare_token: !current.clear_cloudflare_token && (Boolean(newToken) || current.has_cloudflare_token) } : current);
      const addressChanged = savedAddress.current?.host !== payload.host || savedAddress.current.port !== payload.port;
      savedAddress.current = { host: payload.host, port: payload.port };
      if (addressChanged) { const address = payload.host.includes(':') ? `[${payload.host}]:${payload.port}` : `${payload.host}:${payload.port}`; notify('info', '服务地址已变更', `配置已生效，新地址为 ${address}。如面板断开，请使用新地址访问。`); }
      else { notify('success', '配置已保存', '所有更改已立即生效。'); onSaved(); }
    } catch { if (!lifetime.current?.signal.aborted) setError('未收到保存结果，请刷新页面确认配置状态。'); }
    finally { if (!lifetime.current?.signal.aborted) setSaving(false); }
  };

  return <motion.main className="page settings-page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
    <PageHeading eyebrow="SYSTEM PREFERENCES" title="服务配置" description="管理 DDNS 引擎、Cloudflare 凭据与网络访问策略。" actions={<button form="settings-form" className="button button-primary" disabled={!form || saving}>{saving ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}{saving ? '正在保存' : '保存更改'}</button>} />
    <div className="settings-layout">
      <aside className="settings-nav glass-panel"><span className="settings-nav-label">配置分类</span><button className={tab === 'ddns' ? 'active' : ''} onClick={() => setTab('ddns')}><span><Cloud size={18} /></span><div><strong>DDNS 同步</strong><small>域名与 Cloudflare</small></div><ChevronRight size={15} /></button><button className={tab === 'network' ? 'active' : ''} onClick={() => setTab('network')}><span><Network size={18} /></span><div><strong>网络访问</strong><small>监听与代理设置</small></div><ChevronRight size={15} /></button><div className="settings-nav-info"><ShieldCheck size={18} /><strong>配置实时生效</strong><p>敏感凭据始终加密存储，不会在面板中显示。</p></div></aside>
      <section className="settings-content glass-panel">
        {loadError ? <div className="settings-load-error"><CircleAlert size={25} /><h3>配置读取失败</h3><p>{loadError}</p></div> : !form ? <div className="records-loading"><span className="loader-orbit" /><strong>正在读取系统配置</strong><p>安全通道建立中…</p></div> : <form id="settings-form" onSubmit={save}>
          <AnimatePresence mode="wait" initial={false}>
            {tab === 'ddns' ? <motion.div key="ddns" className="settings-section" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.2 }}>
              <header className="settings-section-head"><span><Cloud size={20} /></span><div><h2>DDNS 同步</h2><p>配置需要动态解析的域名与 Cloudflare API。</p></div>{status?.cloudflare_configured ? <b className="configured-badge"><Check size={13} /> 已连接</b> : <button type="button" className="text-button" onClick={onSetup}>快速配置 <ChevronRight size={14} /></button>}</header>
              <div className="form-grid"><Field label="同步域名" htmlFor="settings-domains" hint="每行一个域名，最多 20 个" full><textarea id="settings-domains" value={form.domains} onChange={event => update('domains', event.target.value)} rows={5} placeholder={'home.example.com\nnas.example.com'} spellCheck={false} /></Field>
                <Field label="Cloudflare API Token" htmlFor="settings-token" hint={form.has_cloudflare_token ? '已安全保存，留空可保留现有 Token' : '需要 Zone 读取与 DNS 编辑权限'} full><div className="input-with-icon"><KeyRound size={17} /><input id="settings-token" type={showToken ? 'text' : 'password'} value={form.cloudflare_token} onChange={event => update('cloudflare_token', event.target.value)} disabled={form.clear_cloudflare_token} autoComplete="off" maxLength={256} placeholder={form.has_cloudflare_token ? '••••••••••••••••••••••••••••' : '输入新的 API Token'} /><button type="button" onClick={() => setShowToken(value => !value)} aria-label={showToken ? '隐藏 Token' : '显示 Token'}>{showToken ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></Field>
                {form.has_cloudflare_token && <div className="danger-zone-inline full"><span><Trash2 size={16} /><span><strong>清除已保存的 Token</strong><small>开启后保存将断开 Cloudflare</small></span></span><label className="switch"><input type="checkbox" checked={form.clear_cloudflare_token} onChange={event => update('clear_cloudflare_token', event.target.checked)} /><span /></label></div>}
                <Field label="同步间隔" htmlFor="settings-interval" hint="允许范围 60–86400 秒"><div className="input-suffix"><Clock3 size={16} /><input id="settings-interval" type="number" min={60} max={86400} required value={form.interval_seconds} onChange={event => update('interval_seconds', event.target.value)} /><span>秒</span></div></Field>
                <div className="field"><label>快捷设置</label><div className="interval-options">{[300, 900, 3600, 21600].map(value => <button type="button" key={value} className={form.interval_seconds === String(value) ? 'active' : ''} onClick={() => update('interval_seconds', String(value))}>{value < 3600 ? `${value / 60} 分钟` : `${value / 3600} 小时`}</button>)}</div></div>
                <Field label="公网 IP 来源" htmlFor="settings-ip-urls" hint="每行一个 HTTPS URL，按顺序自动故障切换" full><textarea id="settings-ip-urls" value={form.ip_urls} onChange={event => update('ip_urls', event.target.value)} rows={4} spellCheck={false} /></Field>
              </div>
            </motion.div> : <motion.div key="network" className="settings-section" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.2 }}>
              <header className="settings-section-head"><span><Network size={20} /></span><div><h2>网络访问</h2><p>设置面板监听地址与反向代理信任边界。</p></div></header>
              <div className="network-warning"><ShieldCheck size={18} /><p>修改监听地址、端口或受信代理可能断开当前面板，请确保新地址仍可访问。</p></div>
              <div className="form-grid"><Field label="监听地址" htmlFor="settings-host" hint="默认 127.0.0.1 仅允许本机访问"><div className="input-with-icon"><Server size={16} /><input id="settings-host" required value={form.host} onChange={event => update('host', event.target.value)} spellCheck={false} /></div></Field><Field label="监听端口" htmlFor="settings-port" hint="允许范围 1–65535"><input id="settings-port" type="number" min={1} max={65535} required value={form.port} onChange={event => update('port', event.target.value)} /></Field><Field label="受信代理" htmlFor="settings-proxies" hint="每行一个 IP 或 CIDR，仅添加实际使用的代理" full><textarea id="settings-proxies" value={form.trusted_proxies} onChange={event => update('trusted_proxies', event.target.value)} rows={5} placeholder={'127.0.0.1\n10.0.0.0/8'} spellCheck={false} /></Field></div>
              <div className="network-preview"><span className="panel-icon"><Globe2 size={18} /></span><div><span>当前访问端点</span><strong>{form.host.includes(':') ? `[${form.host}]` : form.host}<b>:</b>{form.port}</strong></div><i /></div>
            </motion.div>}
          </AnimatePresence>
          {error && <motion.p className="form-message form-error" role="alert" initial={{ opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }}><CircleAlert size={16} />{error}</motion.p>}
          <footer className="settings-form-footer"><span><LockKeyhole size={14} /> 配置通过加密连接安全保存</span><button type="submit" className="button button-primary" disabled={saving}>{saving ? <LoaderCircle className="spin" size={17} /> : <Save size={16} />}{saving ? '正在保存…' : '保存并应用'}</button></footer>
        </form>}
      </section>
    </div>
  </motion.main>;
}

function Field({ label, htmlFor, hint, full = false, children }: { label: string; htmlFor: string; hint: string; full?: boolean; children: React.ReactNode }) {
  return <div className={`field ${full ? 'full' : ''}`}><label htmlFor={htmlFor}>{label}</label>{children}<small>{hint}</small></div>;
}
function splitLines(value: string) { return value.split(/[\s,，]+/u).map(item => item.trim()).filter(Boolean); }

interface SetupProps { open: boolean; onClose: () => void; adminToken: string; status: DdnsStatus | null; onSaved: () => void; onUnauthorized: () => void; }
export function CloudflareSetup({ open, onClose, adminToken, status, onSaved, onUnauthorized }: SetupProps) {
  const [domains, setDomains] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDomains(status?.records.map(record => record.name).join('\n') ?? ''); setToken(''); setError(''); } }, [open]);
  const submit = async () => {
    setBusy(true); setError('');
    try { const response = await configureCloudflare(adminToken, splitLines(domains), token.trim()); if (response.ok || response.status === 409) { setToken(''); onSaved(); onClose(); } else if (response.status === 401) onUnauthorized(); else setError(({ 400: '请检查域名或 Cloudflare Token 的格式。', 422: '无法访问目标 Cloudflare Zone，请检查域名和 Token 权限。', 504: '查询 Cloudflare 超时，请稍后重试。' } as Record<number, string>)[response.status] || '无法保存 Token，请检查服务日志和配置目录权限。'); } catch { setError('连接失败，请稍后再试。'); } finally { setBusy(false); }
  };
  return <Modal open={open} onClose={() => { if (!busy) onClose(); }} title="连接 Cloudflare" eyebrow="CLOUD PROVIDER SETUP" className="setup-modal" footer={<><button className="button button-ghost" onClick={onClose} disabled={busy}>取消</button><button className="button button-primary" onClick={submit} disabled={busy || !domains.trim() || !token.trim()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Cloud size={17} />}{busy ? '正在验证并保存…' : '保存并开始同步'}</button></>}>
    <div className="setup-intro"><span><Cloud size={26} /></span><div><strong>只需一步，开启动态 DNS</strong><p>Token 将使用本地密钥加密保存，不会以明文展示。</p></div></div>
    <div className="field"><label htmlFor="setup-domains">同步域名</label><textarea id="setup-domains" rows={4} value={domains} onChange={event => setDomains(event.target.value)} placeholder={'home.example.com\nnas.example.com'} spellCheck={false} /><small>每行一个域名，最多 20 个</small></div><div className="field"><label htmlFor="setup-token">Cloudflare API Token</label><div className="input-with-icon"><KeyRound size={17} /><input id="setup-token" type="password" value={token} onChange={event => setToken(event.target.value)} autoComplete="off" maxLength={256} placeholder="输入 API Token" /></div><small>需要目标 Zone 的读取权限与 DNS 编辑权限</small></div>
    {error && <p className="form-message form-error"><CircleAlert size={16} />{error}</p>}<div className="setup-security"><ShieldCheck size={16} /><span>AES-256-GCM 加密存储</span><span>·</span><span>仅用于 Cloudflare API</span></div>
  </Modal>;
}


