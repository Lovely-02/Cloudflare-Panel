import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Cloud, ExternalLink } from 'lucide-react';
import { AmbientBackground } from './components/Ambient';
import { Login } from './components/Login';
import { Shell } from './components/Shell';
import { ConfirmProvider, Modal, PageHeading, ToastViewport } from './components/UI';
import { Overview } from './pages/Overview';
import { Records } from './pages/Records';
import { CloudflareSetup, Settings } from './pages/Settings';
import { Security } from './pages/Security';
import { CloudDns } from './pages/CloudDns';
import { CloudflareConsole } from './pages/CloudflareConsole';
import { CustomHostnames } from './pages/CustomHostnames';
import { PrivateRoutes } from './pages/PrivateRoutes';
import { TunnelRoutes } from './pages/TunnelRoutes';
import { Tunnels } from './pages/Tunnels';
import { createSession, fetchStatus, readSession, requestSync, revokeSession, rotateAdminToken, saveSession } from './lib/api';
import { serviceState } from './lib/utils';
import type { DdnsStatus, PageId, Theme, ToastItem, ToastTone } from './types';

interface Session { controller: AbortController; refresh: () => Promise<void>; rotating: boolean }
const pageIds: PageId[] = ['overview', 'sync', 'dns', 'tunnels', 'hostnames', 'api', 'settings', 'security'];
function pageFromHash(): PageId {
  const value = window.location.hash.replace(/^#\/?/u, '') as PageId;
  return pageIds.includes(value) ? value : 'overview';
}
function initialTheme(): Theme {
  try { const saved = localStorage.getItem('ddns-theme'); if (saved === 'dark' || saved === 'light') return saved; } catch { /* Storage is optional. */ }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [sessionToken, setSessionToken] = useState(readSession);
  const [loggingOut, setLoggingOut] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [mustChangeAdminKey, setMustChangeAdminKey] = useState(false);
  const [status, setStatus] = useState<DdnsStatus | null>(null);
  const [activePage, setActivePage] = useState<PageId>(pageFromHash);
  const [connectionError, setConnectionError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pendingPage, setPendingPage] = useState<PageId | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const session = useRef<Session | null>(null);
  const toastId = useRef(0);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111318' : '#f5f6f8');
    try { localStorage.setItem('ddns-theme', theme); } catch { /* Storage is optional. */ }
  }, [theme]);

  useEffect(() => {
    const followLocation = () => setActivePage(pageFromHash());
    window.addEventListener('hashchange', followLocation);
    window.addEventListener('popstate', followLocation);
    if (!window.location.hash) window.history.replaceState(null, '', '#overview');
    return () => { window.removeEventListener('hashchange', followLocation); window.removeEventListener('popstate', followLocation); };
  }, []);

  const notify = useCallback((tone: ToastTone, title: string, description?: string) => {
    const id = ++toastId.current;
    setToasts(current => [...current.slice(-3), { id, tone, title, description }]);
    window.setTimeout(() => setToasts(current => current.filter(toast => toast.id !== id)), tone === 'error' ? 6500 : 4200);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);
  const toggleTheme = useCallback(() => {
    const apply = () => flushSync(() => setTheme(current => current === 'dark' ? 'light' : 'dark'));
    const doc = document as Document & { startViewTransition?: (callback: () => void) => void };
    if (doc.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(apply);
    else apply();
  }, []);

  const login = async (adminKey: string) => {
    setLoginBusy(true); setLoginError('');
    try {
      const response = await createSession(adminKey, AbortSignal.timeout(10000));
      if (response.status === 429) { const retry = Number(response.headers.get('Retry-After')); setLoginError(retry > 0 ? `尝试次数过多，请在 ${retry} 秒后重试。` : '尝试次数过多，请稍后重试。'); return; }
      if (response.status === 401) { setLoginError('管理员密钥不正确，请重新输入。'); return; }
      if (!response.ok) throw new Error('status');
      const { session: token, status, must_change_admin_key } = await response.json() as {
        session: string; status: DdnsStatus | null; must_change_admin_key: boolean;
      };
      saveSession(token);
      setMustChangeAdminKey(must_change_admin_key);
      setStatus(status); setSessionToken(token); setActivePage(pageFromHash());
    } catch { setLoginError('无法连接管理服务，请检查服务状态后重试。'); }
    finally { setLoginBusy(false); }
  };
  const clearSession = useCallback(() => {
    saveSession(null);
    setMustChangeAdminKey(false);
    session.current?.controller.abort(); session.current = null;
    setSessionToken(null); setStatus(null); setSubmitting(false); setConnectionError(''); setSetupOpen(false); setLoginError(''); setToasts([]); setSettingsDirty(false); setPendingPage(null);
  }, []);
  const logout = async () => {
    if (!sessionToken || session.current?.rotating || loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await revokeSession(sessionToken, AbortSignal.timeout(10000));
      if (!response.ok && response.status !== 401) throw new Error('logout');
      clearSession();
    } catch {
      notify('error', '退出失败', '无法连接管理服务，请稍后重试。');
    } finally {
      setLoggingOut(false);
    }
  };
  const expireSession = useCallback(() => {
    if (session.current?.rotating) return;
    clearSession(); setLoginError('会话已失效，请重新登录。');
  }, [clearSession]);

  useEffect(() => {
    if (!sessionToken) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let pending: Promise<void> | undefined;
    const refresh = (): Promise<void> => {
      if (signal.aborted) return Promise.resolve();
      if (pending) return pending;
      if (timer) clearTimeout(timer);
      pending = (async () => {
        try {
          const response = await fetchStatus(sessionToken, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
          if (signal.aborted) return;
          if (response.status === 401) { if (!session.current?.rotating) expireSession(); return; }
          if (response.status === 428) { setMustChangeAdminKey(true); setStatus(null); setConnectionError(''); return; }
          if (!response.ok) throw new Error('status');
          const snapshot = await response.json() as DdnsStatus;
          if (!signal.aborted) { setStatus(snapshot); setConnectionError(''); }
        } catch { if (!signal.aborted) setConnectionError('面板暂时无法连接服务，正在自动重试。'); }
        finally { pending = undefined; if (!signal.aborted) timer = window.setTimeout(refresh, 4000); }
      })();
      return pending;
    };
    session.current = { controller, refresh, rotating: false };
    void refresh();
    return () => { controller.abort(); if (timer) clearTimeout(timer); if (session.current?.controller === controller) session.current = null; };
  }, [sessionToken, expireSession]);
  const refresh = useCallback(async () => { await session.current?.refresh(); }, []);

  const sync = useCallback(async () => {
    const active = session.current;
    if (!active || !sessionToken || submitting) return;
    setSubmitting(true);
    try {
      const response = await requestSync(sessionToken, AbortSignal.any([active.controller.signal, AbortSignal.timeout(10000)]));
      if (active.controller.signal.aborted) return;
      const messages: Record<number, { title: string; description: string; tone: ToastTone }> = {
        202: { title: '同步任务已启动', description: '正在检测公网 IP 并更新 DNS 记录。', tone: 'success' },
        409: { title: '同步已在进行中', description: '请等待当前任务完成。', tone: 'info' },
        429: { title: '操作过于频繁', description: '两次手动同步至少间隔 30 秒。', tone: 'info' },
        401: { title: '会话已失效', description: '请重新登录。', tone: 'error' },
        403: { title: '同步请求被拒绝', description: '请刷新页面后重试。', tone: 'error' },
        412: { title: '尚未配置 Cloudflare', description: '请先完成 API Token 配置。', tone: 'error' },
      };
      const message = messages[response.status] ?? { title: '暂时无法发起同步', description: '请稍后重试。', tone: 'error' as const };
      notify(message.tone, message.title, message.description);
      if (response.status === 401) expireSession();
      await active.refresh();
    } catch { if (!active.controller.signal.aborted) notify('error', '连接失败', '无法发起同步，请检查服务连接。'); }
    finally { if (!active.controller.signal.aborted) setSubmitting(false); }
  }, [sessionToken, submitting, notify, expireSession]);

  const rotate = useCallback(async (custom: string | null): Promise<string> => {
    const active = session.current;
    if (!active || !sessionToken || active.rotating || loggingOut) throw new Error('当前无法更换密钥，请稍后重试。');
    if (custom !== null && (!/^[!-~]{16,128}$/u.test(custom))) throw new Error('新密钥格式无效，或与当前密钥相同。');
    active.rotating = true; setRotating(true);
    try {
      const response = await rotateAdminToken(sessionToken, custom, AbortSignal.any([active.controller.signal, AbortSignal.timeout(15000)]));
      if (response.status === 401) { clearSession(); setLoginError('会话已失效，请重新登录。'); throw new Error('管理员密钥已失效，请重新登录。'); }
      if (response.status === 409) throw new Error('配置文件中的密钥已变更，请重启服务后登录。');
      if (response.status === 400) throw new Error('新密钥格式无效，或与当前密钥相同。');
      if (!response.ok) throw new Error('无法保存新密钥，请检查服务日志和配置目录权限。');
      const { token, session: nextSession } = await response.json() as { token: string; session: string };
      if (active.controller.signal.aborted) throw new Error('操作已取消。');
      saveSession(nextSession);
      active.controller.abort(); setSubmitting(false); setConnectionError(''); setSessionToken(nextSession); setMustChangeAdminKey(false);
      return token;
    } catch (reason) {
      if (reason instanceof TypeError) throw new Error('未收到更换结果。若会话已失效，请尝试使用新密钥登录。');
      throw reason;
    } finally { active.rotating = false; setRotating(false); }
  }, [sessionToken, clearSession, loggingOut]);

  const state = serviceState(status, connectionError);
  const syncing = submitting || !!status?.running;
  const canSync = !!status?.cloudflare_configured && !connectionError && !syncing;
  const navigate = useCallback((page: PageId) => {
    if (activePage === 'settings' && settingsDirty && page !== 'settings') { setPendingPage(page); return; }
    setActivePage(page);
    if (window.location.hash !== `#${page}`) window.history.pushState(null, '', `#${page}`);
  }, [activePage, settingsDirty]);
  const confirmNavigation = () => {
    if (!pendingPage) return;
    const target = pendingPage;
    setSettingsDirty(false); setPendingPage(null); setActivePage(target);
    window.history.pushState(null, '', `#${target}`);
  };
  const openSetup = useCallback(() => setSetupOpen(true), []);

  const cloudflarePage = (content: React.ReactNode) => status?.cloudflare_configured ? content : <SetupRequired loading={!status} onSetup={openSetup} />;
  let page: React.ReactNode;
  if (activePage === 'overview') page = <Overview status={status} connectionError={connectionError} syncing={submitting} onSync={sync} onNavigate={navigate} onSetup={openSetup} notifyCopy={message => notify('success', message)} />;
  else if (activePage === 'sync') page = <Records status={status} connectionError={connectionError} syncing={submitting} onSync={sync} onSetup={openSetup} notify={(title, description) => notify('success', title, description)} />;
  else if (activePage === 'settings') page = <Settings key={settingsRevision} adminToken={sessionToken ?? ''} status={status} onUnauthorized={expireSession} onSaved={refresh} onSetup={openSetup} notify={notify} onDirtyChange={setSettingsDirty} />;
  else if (activePage === 'security') page = <Security rotating={rotating} onRotate={rotate} notify={notify} />;
  else if (activePage === 'dns') page = <ResourcePage title="DNS 记录" description="查看、筛选并编辑当前 Zone 中的 Cloudflare 解析记录。">{cloudflarePage(<CloudDns token={sessionToken ?? ''} onUnauthorized={expireSession} />)}</ResourcePage>;
  else if (activePage === 'tunnels') page = <TunnelWorkspace token={sessionToken ?? ''} configured={!!status?.cloudflare_configured} loading={!status} onSetup={openSetup} onUnauthorized={expireSession} />;
  else if (activePage === 'hostnames') page = <ResourcePage title="自定义主机名" description="管理 SaaS 主机名、证书验证状态与回退源。">{cloudflarePage(<CustomHostnames token={sessionToken ?? ''} onUnauthorized={expireSession} />)}</ResourcePage>;
  else page = <ResourcePage title="Cloudflare API" description="面向高级用户的受限接口控制台，变更请求会直接提交至 Cloudflare。" actions={<a className="button button-secondary" href="https://developers.cloudflare.com/api/" target="_blank" rel="noreferrer">API 文档<ExternalLink size={15} /></a>}>{cloudflarePage(<CloudflareConsole token={sessionToken ?? ''} initial={null} onUnauthorized={expireSession} />)}</ResourcePage>;

  return <ConfirmProvider>
    <AmbientBackground />
    {sessionToken && mustChangeAdminKey ? <Login key="initialize" busy={rotating} restoring={false} error={connectionError} theme={theme} onTheme={toggleTheme} onLogin={login} onInitialize={rotate} />
    : sessionToken && status ? <Shell activePage={activePage} onNavigate={navigate} theme={theme} onTheme={toggleTheme} onLogout={logout} onSync={sync} onRefresh={refresh} status={status} state={state} canSync={canSync} syncing={syncing}>
      <AnimatePresence mode="wait" initial={false}><motion.div key={activePage} className="page-transition" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>{page}</motion.div></AnimatePresence>
      <CloudflareSetup open={setupOpen} onClose={() => setSetupOpen(false)} adminToken={sessionToken} status={status} onSaved={() => { notify('success', 'Cloudflare 已连接', '配置已保存，同步服务已启动。'); setSettingsRevision(value => value + 1); void refresh(); }} onUnauthorized={expireSession} />
      <Modal open={pendingPage !== null} onClose={() => setPendingPage(null)} title="放弃未保存的修改？" description="当前设置尚未应用，离开后这些修改将丢失。" footer={<><button className="button button-secondary" onClick={() => setPendingPage(null)}>继续编辑</button><button className="button button-danger" onClick={confirmNavigation}>放弃并离开</button></>}><p className="confirm-detail">如需保留修改，请返回设置页并点击“保存并应用”。</p></Modal>
    </Shell> : <Login busy={loginBusy || !!sessionToken} restoring={!!sessionToken} error={sessionToken ? connectionError : loginError} theme={theme} onTheme={toggleTheme} onLogin={login} />}
    <ToastViewport toasts={toasts} dismiss={dismissToast} />
  </ConfirmProvider>;
}

function ResourcePage({ title, description, actions, children }: { title: string; description: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return <main className="page"><PageHeading title={title} description={description} actions={actions} />{children}</main>;
}
function SetupRequired({ loading, onSetup }: { loading: boolean; onSetup: () => void }) {
  return <section className="panel setup-required"><span className="empty-icon"><Cloud size={25} /></span><h2>{loading ? '正在读取 Cloudflare 配置' : '连接 Cloudflare 后继续'}</h2><p>{loading ? '正在与服务建立连接…' : '此功能需要一个具有目标 Zone 读取和 DNS 编辑权限的 API Token。'}</p>{!loading && <button className="button button-primary" onClick={onSetup}>配置 Cloudflare<ArrowRight size={16} /></button>}</section>;
}
function TunnelWorkspace({ token, configured, loading, onSetup, onUnauthorized }: { token: string; configured: boolean; loading: boolean; onSetup: () => void; onUnauthorized: () => void }) {
  const [selected, setSelected] = useState<{ id: string; name: string; mode: 'public' | 'private' } | null>(null);
  const Routes = selected?.mode === 'private' ? PrivateRoutes : TunnelRoutes;
  return <ResourcePage title={selected ? selected.name : 'Cloudflare 隧道'} description={selected ? '配置此隧道的访问路由与源站服务。' : '创建连接器，并管理公开主机名与私有网络路由。'}>
    {!configured ? <SetupRequired loading={loading} onSetup={onSetup} /> : selected ? <Routes key={selected.id} token={token} tunnel={selected} onBack={() => setSelected(null)} onUnauthorized={onUnauthorized} /> : <Tunnels token={token} onUnauthorized={onUnauthorized} onConfigure={(tunnel, mode) => setSelected({ ...tunnel, mode })} />}
  </ResourcePage>;
}
