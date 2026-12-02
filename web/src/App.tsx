import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AmbientBackground } from './components/Ambient';
import { Login } from './components/Login';
import { Shell } from './components/Shell';
import { ToastViewport } from './components/UI';
import { Overview } from './pages/Overview';
import { Records } from './pages/Records';
import { CloudflareSetup, Settings } from './pages/Settings';
import { Security } from './pages/Security';
import { fetchStatus, requestSync, rotateAdminToken } from './lib/api';
import { serviceState } from './lib/utils';
import type { DdnsStatus, PageId, Theme, ToastItem, ToastTone } from './types';

interface Session {
  controller: AbortController;
  refresh: () => Promise<void>;
  rotating: boolean;
}

function initialTheme(): Theme {
  try { const saved = localStorage.getItem('ddns-theme'); if (saved === 'dark' || saved === 'light') return saved; } catch { /* Storage is optional. */ }
  return 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [status, setStatus] = useState<DdnsStatus | null>(null);
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [connectionError, setConnectionError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const session = useRef<Session | null>(null);
  const toastId = useRef(0);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#080b14' : '#e9edf5');
    try { localStorage.setItem('ddns-theme', theme); } catch { /* Storage is optional. */ }
  }, [theme]);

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

  const login = async (token: string) => {
    setLoginBusy(true); setLoginError('');
    try {
      const response = await fetchStatus(token, AbortSignal.timeout(10000));
      if (response.status === 429) { const retry = Number(response.headers.get('Retry-After')); setLoginError(retry > 0 ? `尝试次数过多，请在 ${retry} 秒后重试。` : '尝试次数过多，请稍后重试。'); return; }
      if (response.status === 401) { setLoginError('管理员密钥不正确，请重新输入。'); return; }
      if (!response.ok) throw new Error('status');
      setStatus(await response.json() as DdnsStatus); setAdminToken(token); setActivePage('overview');
    } catch { setLoginError('无法连接管理服务，请稍后重试。'); }
    finally { setLoginBusy(false); }
  };

  const logout = useCallback(() => {
    session.current?.controller.abort(); session.current = null;
    setAdminToken(null); setStatus(null); setSubmitting(false); setConnectionError(''); setSetupOpen(false); setLoginError(''); setToasts([]);
  }, []);
  const expireSession = useCallback(() => {
    if (session.current?.rotating) return;
    logout(); setLoginError('管理员密钥已失效，请重新登录。');
  }, [logout]);

  useEffect(() => {
    if (!adminToken) return;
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
          const response = await fetchStatus(adminToken, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
          if (signal.aborted) return;
          if (response.status === 401) { if (!session.current?.rotating) expireSession(); return; }
          if (!response.ok) throw new Error('status');
          const snapshot = await response.json() as DdnsStatus;
          if (!signal.aborted) { setStatus(snapshot); setConnectionError(''); }
        } catch { if (!signal.aborted) setConnectionError('面板暂时无法连接服务，正在自动重试。'); }
        finally { pending = undefined; if (!signal.aborted) timer = window.setTimeout(refresh, 4000); }
      })();
      return pending;
    };
    session.current = { controller, refresh, rotating: false };
    timer = window.setTimeout(refresh, 4000);
    return () => { controller.abort(); if (timer) clearTimeout(timer); if (session.current?.controller === controller) session.current = null; };
  }, [adminToken, expireSession]);

  const refresh = useCallback(async () => { await session.current?.refresh(); }, []);

  const sync = useCallback(async () => {
    const active = session.current;
    if (!active || !adminToken || submitting) return;
    setSubmitting(true);
    try {
      const response = await requestSync(adminToken, AbortSignal.any([active.controller.signal, AbortSignal.timeout(10000)]));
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
  }, [adminToken, submitting, notify, expireSession]);

  const rotate = useCallback(async (custom: string | null): Promise<string> => {
    const active = session.current;
    if (!active || !adminToken || active.rotating) throw new Error('当前无法更换密钥，请稍后重试。');
    if (custom !== null && (!/^[!-~]{16,128}$/u.test(custom) || custom === adminToken)) throw new Error('新密钥格式无效，或与当前密钥相同。');
    active.rotating = true; setRotating(true);
    try {
      const response = await rotateAdminToken(adminToken, custom, AbortSignal.any([active.controller.signal, AbortSignal.timeout(15000)]));
      if (response.status === 401) { logout(); setLoginError('管理员密钥已失效，请重新登录。'); throw new Error('管理员密钥已失效，请重新登录。'); }
      if (response.status === 409) throw new Error('配置文件中的密钥已通过命令行更换，请重启服务后登录。');
      if (response.status === 400) throw new Error('密钥需要 16–128 个无空格的 ASCII 字符。');
      if (!response.ok) throw new Error('无法保存新密钥，请检查服务日志和配置目录权限。');
      const { token } = await response.json() as { token: string };
      if (active.controller.signal.aborted) throw new Error('操作已取消。');
      active.controller.abort(); setSubmitting(false); setConnectionError(''); setAdminToken(token);
      return token;
    } catch (reason) {
      if (reason instanceof TypeError) throw new Error('未收到更换结果。若旧密钥已失效，请使用 ddns-rs set-admin 重置后重启。');
      throw reason;
    } finally { active.rotating = false; setRotating(false); }
  }, [adminToken, logout]);

  const state = serviceState(status, connectionError);
  const syncing = submitting || !!status?.running;
  const canSync = !!status?.cloudflare_configured && !connectionError && !syncing;
  const navigate = useCallback((page: PageId) => { setActivePage(page); }, []);

  return <>
    <AmbientBackground />
    {adminToken ? <Shell activePage={activePage} onNavigate={navigate} theme={theme} onTheme={toggleTheme} onLogout={logout} onSync={sync} onRefresh={refresh} status={status} state={state} canSync={canSync} syncing={syncing}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={activePage} className="page-transition" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
          {activePage === 'overview' && <Overview status={status} connectionError={connectionError} syncing={submitting} onSync={sync} onNavigate={navigate} onSetup={() => setSetupOpen(true)} notifyCopy={message => notify('success', message)} />}
          {activePage === 'records' && <Records status={status} connectionError={connectionError} syncing={submitting} onSync={sync} onSetup={() => setSetupOpen(true)} notify={(title, description) => notify('success', title, description)} />}
          {activePage === 'settings' && <Settings key={settingsRevision} adminToken={adminToken} status={status} onUnauthorized={expireSession} onSaved={refresh} onSetup={() => setSetupOpen(true)} notify={notify} />}
          {activePage === 'security' && <Security rotating={rotating} onRotate={rotate} notify={notify} />}
        </motion.div>
      </AnimatePresence>
      <CloudflareSetup open={setupOpen} onClose={() => setSetupOpen(false)} adminToken={adminToken} status={status} onSaved={() => { notify('success', 'Cloudflare 已连接', 'DDNS 配置已保存，同步服务已启动。'); setSettingsRevision(value => value + 1); void refresh(); }} onUnauthorized={expireSession} />
    </Shell> : <Login busy={loginBusy} error={loginError} theme={theme} onTheme={toggleTheme} onLogin={login} />}
    <ToastViewport toasts={toasts} dismiss={dismissToast} />
  </>;
}
