import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import './style.css';

const outcomes = { created: '已创建', updated: '已更新', unchanged: '已同步' };
const clock = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });

function initialTheme() {
  try {
    const saved = localStorage.getItem('ddns-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // The system preference works when browser storage is disabled.
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function NetworkGraphic() {
  return <div className="network-graphic" aria-hidden="true">
    <div className="network-axis" />
    <div className="network-ring ring-outer" />
    <div className="network-ring ring-middle" />
    <div className="network-ring ring-inner" />
    <div className="network-sweep" />
    <div className="network-core"><span /></div>
  </div>;
}

function Login({ onLogin, error, busy }) {
  const [token, setToken] = useState('');

  return (
    <main className="login">
      <section className="login-card" aria-labelledby="login-title">
        <NetworkGraphic />
        <h1 id="login-title">管理员登录</h1>
        <p>输入服务生成的管理员密钥，进入云团面板。</p>
        <form onSubmit={event => { event.preventDefault(); onLogin(token.trim()); }}>
          <label htmlFor="admin-token">管理员密钥</label>
          <input id="admin-token" type="password" autoComplete="off" required
            value={token} onChange={event => setToken(event.target.value)} />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy || !token.trim()}>
            {busy ? '正在验证…' : '进入面板'}
          </button>
        </form>
      </section>
    </main>
  );
}

function CloudflareSetup({ adminToken, status, onSaved }) {
  const [domains, setDomains] = useState(status.records.map(record => record.name).join('\n'));
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/cloudflare-token', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domains: domains.split(/[\s,，]+/u).filter(Boolean),
          token: token.trim(),
        }),
      });
      if (response.ok || response.status === 409) {
        setToken('');
        await onSaved(response.ok);
      } else if (response.status === 400) {
        setError('请检查域名或 Cloudflare Token 的格式。');
      } else if (response.status === 422) {
        setError('无法找到或访问域名所属的 Cloudflare Zone。请检查域名和 Token 权限。');
      } else if (response.status === 504) {
        setError('查询 Cloudflare 超时，请稍后重试。');
      } else if (response.status === 401) {
        await onSaved(false);
      } else {
        setError('无法保存 Token，请检查服务日志和配置目录权限。');
      }
    } catch {
      setError('连接失败，请稍后再试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="record-card setup-card" aria-labelledby="setup-title">
      <h2 id="setup-title">配置 Cloudflare DDNS</h2>
      <p>填写同步域名和拥有目标 Zone 读取、DNS 编辑权限的 API Token。</p>
      <form onSubmit={submit}>
        <label htmlFor="ddns-domains">同步域名（每行一个，最多 20 个）</label>
        <textarea id="ddns-domains" value={domains} required rows={3}
          placeholder="home.example.com" autoComplete="off" spellCheck={false}
          onChange={event => setDomains(event.target.value)} />
        <label htmlFor="cloudflare-token">Cloudflare API Token</label>
        <input id="cloudflare-token" type="password" value={token} required autoComplete="off"
          maxLength={256} onChange={event => setToken(event.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy || !domains.trim() || !token.trim()}>
          {busy ? '正在保存…' : '保存并同步'}
        </button>
      </form>
    </section>
  );
}

function SettingsPanel({ adminToken, onUnauthorized, onSaved }) {
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const lifetime = useRef(null);
  const savedAddress = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = signal;
    setForm(null);
    setLoadError('');
    async function load() {
      try {
        const response = await fetch('/api/settings', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          headers: { Authorization: 'Bearer ' + adminToken },
        });
        if (signal.aborted) return;
        if (response.status === 401) {
          onUnauthorized();
          return;
        }
        if (!response.ok) throw new Error();
        const saved = await response.json();
        if (signal.aborted) return;
        savedAddress.current = { host: saved.host, port: saved.port };
        setForm({
          ...saved, domains: saved.domains.join('\n'), ip_urls: saved.ip_urls.join('\n'),
          trusted_proxies: saved.trusted_proxies.join('\n'), cloudflare_token: '',
          clear_cloudflare_token: false,
        });
      } catch {
        if (!signal.aborted) setLoadError('无法读取配置，请刷新页面后重试。');
      }
    }
    load();
    return () => controller.abort();
  }, [adminToken, onUnauthorized]);

  function update(event) {
    const { name, value, type, checked } = event.target;
    setForm(current => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
    setMessage('');
    setError('');
  }

  async function save(event) {
    event.preventDefault();
    const signal = lifetime.current;
    setSaving(true);
    setMessage('');
    setError('');
    const newToken = form.clear_cloudflare_token ? '' : form.cloudflare_token.trim();
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
        headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: form.host.trim(), port: Number(form.port), interval_seconds: Number(form.interval_seconds),
          domains: form.domains.split(/[\s,，]+/u).filter(Boolean),
          trusted_proxies: form.trusted_proxies.split(/[\s,，]+/u).filter(Boolean),
          ip_urls: form.ip_urls.trim().split(/\r?\n/u).map(url => url.trim()).filter(Boolean),
          cloudflare_token: newToken, clear_cloudflare_token: form.clear_cloudflare_token,
        }),
      });
      if (signal.aborted) return;
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        if (!signal.aborted) setError(failure.message || '配置保存失败，请检查输入后重试。');
        return;
      }
      setForm(current => ({
        ...current, cloudflare_token: '', clear_cloudflare_token: false,
        has_cloudflare_token: !current.clear_cloudflare_token && (Boolean(newToken) || current.has_cloudflare_token),
      }));
      const host = form.host.trim();
      const port = Number(form.port);
      const addressChanged = host !== savedAddress.current.host || port !== savedAddress.current.port;
      savedAddress.current = { host, port };
      if (addressChanged) {
        const address = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
        setMessage(`配置已生效，服务已切换到 ${address}。如当前面板断开，请使用新地址，或更新反向代理的转发目标。`);
      } else {
        setMessage('配置已保存并生效。');
        onSaved();
      }
    } catch {
      if (!signal.aborted) setError('未收到保存结果，请刷新页面确认。');
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  return (
    <section className="record-card setup-card settings-panel" aria-labelledby="settings-title">
      <h2 id="settings-title">服务配置</h2>
      <p>保存后立即生效。修改监听地址、端口或受信代理可能断开当前面板。</p>
      {loadError ? <p className="error" role="alert">{loadError}</p> : form ? <form onSubmit={save}>
        <fieldset disabled={saving}>
          <legend>DNS 同步</legend>
          <label htmlFor="settings-domains">同步域名（每行一个，最多 20 个）</label>
          <textarea id="settings-domains" name="domains" value={form.domains} onChange={update} rows={4}
            spellCheck={false} placeholder="home.example.com" />
          <label htmlFor="settings-token">Cloudflare API Token</label>
          <input id="settings-token" name="cloudflare_token" type="password" value={form.cloudflare_token}
            onChange={update} disabled={form.clear_cloudflare_token} autoComplete="off" maxLength={256}
            placeholder={form.has_cloudflare_token ? '留空保留现有 Token' : '输入新的 Token'} />
          {form.has_cloudflare_token && <label className="settings-checkbox">
            <input name="clear_cloudflare_token" type="checkbox" checked={form.clear_cloudflare_token}
              onChange={update} /> 清除已保存的 Token
          </label>}
          <label htmlFor="settings-interval">同步间隔（秒）</label>
          <input id="settings-interval" name="interval_seconds" type="number" min={60} max={86400}
            required value={form.interval_seconds} onChange={update} />
          <label htmlFor="settings-ip-urls">备用公网 IP 来源（每行一个 HTTPS URL）</label>
          <textarea id="settings-ip-urls" name="ip_urls" value={form.ip_urls} onChange={update}
            rows={3} spellCheck={false} />
        </fieldset>
        <fieldset disabled={saving}>
          <legend>访问设置</legend>
          <label htmlFor="settings-host">监听地址</label>
          <input id="settings-host" name="host" required value={form.host} onChange={update} spellCheck={false} />
          <label htmlFor="settings-port">端口</label>
          <input id="settings-port" name="port" type="number" min={1} max={65535}
            required value={form.port} onChange={update} />
          <label htmlFor="settings-proxies">受信代理（每行一个 IP 或 CIDR）</label>
          <textarea id="settings-proxies" name="trusted_proxies" value={form.trusted_proxies}
            onChange={update} rows={3} spellCheck={false} />
        </fieldset>
        <div className="settings-actions">
          <button type="submit" className="primary" disabled={saving}>{saving ? '正在保存…' : '保存配置'}</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </form> : <p role="status">正在读取配置…</p>}
    </section>
  );
}

function App() {
  const [theme, setTheme] = useState(initialTheme);
  const [adminToken, setAdminToken] = useState(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [status, setStatus] = useState(null);
  const [connectionError, setConnectionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const [newAdminToken, setNewAdminToken] = useState(null);
  const [customAdmin, setCustomAdmin] = useState('');
  const [confirmAdmin, setConfirmAdmin] = useState('');
  const [adminMessage, setAdminMessage] = useState('');
  const session = useRef(null);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('ddns-theme', theme); } catch { /* Optional preference. */ }
  }, [theme]);

  function toggleTheme() {
    const applyTheme = () => flushSync(() => setTheme(current => current === 'dark' ? 'light' : 'dark'));
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(applyTheme);
    } else {
      applyTheme();
    }
  }

  async function login(token) {
    setLoginBusy(true);
    setLoginError('');
    try {
      const response = await fetch('/api/status', {
        signal: AbortSignal.timeout(10000), cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token },
      });
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('Retry-After'));
        setLoginError(retryAfter > 0 ? `尝试次数过多，请在 ${retryAfter} 秒后重试。` : '尝试次数过多，请稍后重试。');
        return;
      }
      if (response.status === 401) {
        setLoginError('管理员密钥不正确。');
        return;
      }
      if (!response.ok) throw new Error();
      setStatus(await response.json());
      setAdminToken(token);
    } catch {
      setLoginError('无法连接管理服务，请稍后再试。');
    } finally {
      setLoginBusy(false);
    }
  }

  const logout = useCallback(() => {
    session.current?.controller.abort();
    setAdminToken(null);
    setStatus(null);
    setSubmitting(false);
    setConnectionError('');
    setActionMessage('');
    setRotating(false);
    setNewAdminToken(null);
    setCustomAdmin('');
    setConfirmAdmin('');
    setAdminMessage('');
  }, []);

  const expireSession = useCallback(() => {
    if (session.current?.rotating) return;
    logout();
    setLoginError('管理员密钥已失效，请重新登录。');
  }, [logout]);

  useEffect(() => {
    if (!adminToken) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    let pending;

    function refresh() {
      if (signal.aborted) return;
      if (pending) return pending;
      clearTimeout(timer);
      pending = (async () => {
        try {
          const response = await fetch('/api/status', {
            signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
            cache: 'no-store',
            headers: { Authorization: 'Bearer ' + adminToken },
          });
          if (signal.aborted) return;
          if (response.status === 401) {
            if (session.current?.rotating) return;
            expireSession();
            return;
          }
          if (!response.ok) throw new Error();
          const snapshot = await response.json();
          if (signal.aborted) return;
          setStatus(snapshot);
          setConnectionError('');
        } catch {
          if (!signal.aborted) {
            setConnectionError('面板暂时无法连接服务，正在重试。');
          }
        } finally {
          pending = undefined;
          if (!signal.aborted) timer = setTimeout(refresh, 4000);
        }
      })();
      return pending;
    }

    session.current = { controller, refresh };
    timer = setTimeout(refresh, 4000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      session.current = null;
    };
  }, [adminToken, expireSession]);

  async function sync() {
    const active = session.current;
    if (!active) return;
    const { signal } = active.controller;
    setSubmitting(true);
    setActionMessage('');
    try {
      const response = await fetch('/api/sync', {
        method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        headers: { 'X-DDNS-Action': 'sync', Authorization: 'Bearer ' + adminToken },
      });
      const messages = {
        202: '已发起同步。',
        409: '同步已经在进行中。',
        429: '两次同步至少间隔 30 秒，请稍后再试。',
        401: '管理员密钥已失效，请重新登录。',
        403: '同步请求被拒绝。',
        412: '请先设置 Cloudflare Token。',
      };
      if (signal.aborted) return;
      setActionMessage(messages[response.status] ?? '暂时无法发起同步。');
      await active.refresh();
    } catch {
      if (!signal.aborted) setActionMessage('连接失败，请稍后再试。');
    } finally {
      if (!signal.aborted) setSubmitting(false);
    }
  }

  async function rotateAdmin(custom = null) {
    if (custom !== null && (!/^[!-~]{16,128}$/u.test(custom) || custom !== confirmAdmin || custom === adminToken)) {
      setAdminMessage('请输入 16–128 个无空格的 ASCII 字符，两次输入须一致，并使用不同于当前密钥的新值。');
      return;
    }
    const active = session.current;
    if (!active || active.rotating || !window.confirm('更换后旧密钥立即失效。确定更换？')) return;
    active.rotating = true;
    setRotating(true);
    setAdminMessage('');
    const { signal } = active.controller;
    try {
      const response = await fetch('/api/admin-token', {
        method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: custom }),
      });
      if (response.status === 401) {
        logout();
        setLoginError('管理员密钥已失效，请重新登录。');
        return;
      }
      if (response.status === 409) {
        setAdminMessage('配置文件中的密钥已通过命令行更换，请重启服务后登录。');
        return;
      }
      if (response.status === 400) {
        setAdminMessage('密钥需要 16–128 个无空格的 ASCII 字符。');
        return;
      }
      if (!response.ok) {
        setAdminMessage('无法保存新密钥，请检查服务日志。');
        return;
      }
      const { token } = await response.json();
      if (signal.aborted) return;
      active.controller.abort();
      setSubmitting(false);
      setConnectionError('');
      setAdminToken(token);
      setCustomAdmin('');
      setConfirmAdmin('');
      if (custom === null) setNewAdminToken(token);
      else setAdminMessage('自定义密钥已保存并生效。');
    } catch {
      if (!signal.aborted) {
        setAdminMessage('未收到更换结果。若旧密钥已失效，可用 ddns-rs set-admin 重置后重启。');
      }
    } finally {
      active.rotating = false;
      setRotating(false);
    }
  }

  const recordFailed = status?.records.some(record => record.error);
  const failed = status?.error || recordFailed;
  const indicator = connectionError ? 'warning' : status?.running ? 'active' : failed ? 'warning' :
    !status?.cloudflare_configured || !status.checked_at ? 'idle' : '';
  const state = connectionError ? '连接中断' : status?.running ? (status.cloudflare_configured ? '同步中' : '正在检测 IPv4') :
    failed ? '需要检查' : status?.cloudflare_configured === false ? '等待配置' :
      status?.checked_at ? '同步正常' : '等待同步';

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark" aria-hidden="true" />云团 <span className="brand-sub">DDNS</span></div>
        {adminToken && <nav className="section-nav" aria-label="面板分区">
          <a href="#overview">运行概览</a>
          <a href="#configuration">服务配置</a>
          <a href="#security">管理员密钥</a>
        </nav>}
        <div className="top-actions">
        <button className="theme" type="button" aria-label="深色模式" aria-pressed={theme === 'dark'}
          onClick={toggleTheme}>
          <span className="theme-icons" aria-hidden="true"><span>☾</span><span>☀</span></span> {theme === 'dark' ? '浅色模式' : '深色模式'}
        </button>
        {adminToken && <button className="theme" type="button" disabled={rotating} onClick={logout}>退出登录</button>}
        </div>
      </header>

      {adminToken ? <main className="dashboard">
        <section className="overview" id="overview" aria-labelledby="panel-title">
        <div className="hero" data-syncing={submitting || !!status?.running}>
          <div className="hero-copy">
            <span className="provider">Cloudflare DNS</span>
            <h1 id="panel-title">动态 DNS</h1>
            <p>公网 IPv4 监测与 DNS 记录同步</p>
            <button type="button" className="primary" onClick={sync}
              disabled={!status?.cloudflare_configured || submitting || status.running || !!connectionError}>
              <span className={submitting || status?.running ? 'sync-icon spinning' : 'sync-icon'} aria-hidden="true">↻</span>
              {submitting || status?.running ? '正在同步' : '立即同步'}
            </button>
          </div>
          <NetworkGraphic />
        </div>

        <div role="status">{(connectionError || actionMessage) &&
          <p key={connectionError || actionMessage} className={connectionError ? 'feedback error' : 'feedback'}>{connectionError || actionMessage}</p>}</div>
        <section className="stats" aria-label="同步概况">
          <article className="stat"><h2>公网 IPv4</h2><p className="numeric"><span className="metric-value" key={status?.ipv4}>{status?.ipv4 ?? '—'}</span></p></article>
          <article className="stat"><h2>上次检查</h2><p>{status?.checked_at ? clock.format(status.checked_at * 1000) : '—'}</p></article>
          <article className="stat"><h2>同步状态</h2><p><span className={`dot ${indicator}`} aria-hidden="true" />{state}</p></article>
        </section>
        {recordFailed && (
          <p>可在服务配置中更换 Cloudflare Token。</p>
        )}
        {status?.error && <p className="error" role="alert">{status.error}</p>}

        <section className="record-card" aria-labelledby="records-title">
          <header className="record-head">
            <h2 id="records-title">DNS 记录</h2>
            {status && <span>每 {status.interval_seconds} 秒检查</span>}
          </header>
          {status ? <ul className="records">
            {status.records.map(record => (
              <li key={record.name}>
                <span className="type">A</span>
                <div className="record-name"><strong>{record.name}</strong>
                  {record.error && <small className="error">{record.error}</small>}
                </div>
                <span key={record.error ? 'error' : record.outcome} className={record.error ? 'record-state warning' : outcomes[record.outcome] ? 'record-state' : 'record-state idle'}>
                  {record.error ? '检查失败' : outcomes[record.outcome] ?? '待检查'}
                </span>
              </li>
            ))}
          </ul> : <p className="pending">等待服务返回记录…</p>}
          {status?.records.length === 0 && <p className="pending">暂无同步域名</p>}
        </section>
        </section>
        <div id="configuration" className="configuration">
          {status?.cloudflare_configured === false &&
            <CloudflareSetup adminToken={adminToken} status={status} onSaved={async saved => {
              if (saved) {
                setActionMessage('DDNS 配置已保存。');
                setSettingsRevision(value => value + 1);
              }
              await session.current?.refresh();
            }} />}
          <SettingsPanel key={settingsRevision} adminToken={adminToken} onUnauthorized={expireSession} onSaved={() => session.current?.refresh()} />
        </div>
        <section id="security" className="record-card setup-card admin-settings" aria-labelledby="admin-settings-title">
          <h2 id="admin-settings-title">管理员密钥</h2>
          {newAdminToken ? <form onSubmit={event => { event.preventDefault(); setNewAdminToken(null); setAdminMessage(''); }}>
            <p>新密钥已生效，请保存后关闭。</p>
            <label htmlFor="new-admin-token">新管理员密钥</label>
            <input id="new-admin-token" value={newAdminToken} readOnly
              onFocus={event => event.target.select()} />
            <button type="button" className="theme" onClick={async () => {
              try {
                await navigator.clipboard.writeText(newAdminToken);
                setAdminMessage('已复制新密钥。');
              } catch {
                setAdminMessage('请选中文本框中的密钥并手动复制。');
              }
            }}>复制密钥</button>
            <button type="submit" className="primary">我已保存</button>
          </form> : <form onSubmit={event => { event.preventDefault(); rotateAdmin(customAdmin); }}>
            <label htmlFor="custom-admin-token">自定义新密钥</label>
            <input id="custom-admin-token" type="password" autoComplete="new-password"
              minLength={16} maxLength={128} required value={customAdmin} disabled={rotating}
              placeholder="16–128 个无空格的 ASCII 字符" onChange={event => setCustomAdmin(event.target.value)} />
            <label htmlFor="confirm-admin-token">确认新密钥</label>
            <input id="confirm-admin-token" type="password" autoComplete="new-password"
              maxLength={128} required value={confirmAdmin} disabled={rotating}
              onChange={event => setConfirmAdmin(event.target.value)} />
            <div className="settings-actions">
              <button type="submit" className="primary" disabled={rotating}>{rotating ? '正在更换…' : '保存自定义密钥'}</button>
              <button type="button" className="theme" onClick={() => rotateAdmin()} disabled={rotating}>随机生成</button>
            </div>
          </form>}
          {adminMessage && <p role="status">{adminMessage}</p>}
        </section>
      </main> : <Login onLogin={login} error={loginError} busy={loginBusy} />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
