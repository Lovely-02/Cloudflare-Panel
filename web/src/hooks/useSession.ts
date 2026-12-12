import { useCallback, useRef, useState } from 'react';
import {
  createSession,
  readSession,
  removeSession,
  requestSync,
  revokeSession,
  rotateAdminToken,
  saveSession,
} from '../lib/api';
import type { DdnsStatus, Notify } from '../types';
import { useStatus } from './useStatus';

interface LoginResponse {
  session: string;
  status: DdnsStatus | null;
  must_change_admin_key: boolean;
}

const syncMessages: Record<number, Parameters<Notify>> = {
  202: ['success', '同步任务已启动', '正在检测公网 IP 并更新 DNS 记录。'],
  409: ['info', '同步已在进行中', '请等待当前任务完成。'],
  429: ['info', '操作过于频繁', '两次手动同步至少间隔 30 秒。'],
  403: ['error', '同步请求被拒绝', '请刷新页面后重试。'],
  412: ['error', '尚未配置 Cloudflare', '请先完成 API Token 配置。'],
};

const expired = '会话已失效，请重新登录。';
const invalidKey = '新密钥格式无效，或与当前密钥相同。';

function sessionFor(token: string | null) {
  return token ? { token, controller: new AbortController() } : null;
}

export function useSession(notify: Notify, clearToasts: () => void) {
  const [session, setSession] = useState(() => sessionFor(readSession()));
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rotating, setRotating] = useState(false);
  // Serialize sign-out and key rotation, both of which invalidate the current session.
  const changingSession = useRef(false);
  const token = session?.token ?? null;

  const clearSession = useCallback(
    (error: string) => {
      if (!session || session.controller.signal.aborted) return;
      session.controller.abort();
      removeSession(session.token);
      setSession(null);
      setSubmitting(false);
      setLoginError(error);
      clearToasts();
    },
    [session, clearToasts],
  );

  const onUnauthorized = useCallback(() => {
    if (!changingSession.current) clearSession(expired);
  }, [clearSession]);

  const { status, mustChangeAdminKey, connectionError, initialize, refresh } = useStatus(
    token,
    onUnauthorized,
  );

  async function login(adminKey: string) {
    setLoginBusy(true);
    setLoginError('');
    try {
      const response = await createSession(adminKey, AbortSignal.timeout(10000));
      if (response.status === 429) {
        const retry = Number(response.headers.get('Retry-After'));
        setLoginError(retry > 0 ? `尝试次数过多，请在 ${retry} 秒后重试。` : '尝试次数过多，请稍后重试。');
        return;
      }
      if (response.status === 401) return setLoginError('管理员密钥不正确，请重新输入。');
      if (!response.ok) throw new Error('login');
      const result = (await response.json()) as LoginResponse;
      saveSession(result.session);
      setSession(sessionFor(result.session));
      initialize(result.status, result.must_change_admin_key);
    } catch {
      setLoginError('无法连接管理服务，请检查服务状态后重试。');
    } finally {
      setLoginBusy(false);
    }
  }

  const logout = useCallback(async () => {
    if (!session || changingSession.current) return;
    changingSession.current = true;
    let revoked = false;
    try {
      const response = await revokeSession(session.token, AbortSignal.timeout(10000));
      revoked = response.ok || response.status === 401;
    } catch {
      // Signing out locally still works when the service is unreachable.
    } finally {
      clearSession('');
      changingSession.current = false;
      if (!revoked) notify('error', '已退出当前浏览器', '服务端会话撤销未获确认。');
    }
  }, [session, clearSession, notify]);

  const sync = useCallback(async () => {
    if (!session || submitting || changingSession.current) return;
    const { signal } = session.controller;
    setSubmitting(true);
    try {
      const response = await requestSync(
        session.token,
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      );
      if (signal.aborted) return;
      if (response.status === 401) return onUnauthorized();
      notify(...(syncMessages[response.status] ?? ['error', '暂时无法发起同步', '请稍后重试。']));
      await refresh();
    } catch {
      if (!signal.aborted) notify('error', '连接失败', '无法发起同步，请检查服务连接。');
    } finally {
      if (!signal.aborted) setSubmitting(false);
    }
  }, [session, submitting, notify, onUnauthorized, refresh]);

  const rotate = useCallback(
    async (custom: string | null): Promise<string> => {
      if (!session || changingSession.current) throw new Error('当前无法更换密钥，请稍后重试。');
      if (custom !== null && !/^[!-~]{16,128}$/u.test(custom)) throw new Error(invalidKey);
      changingSession.current = true;
      setRotating(true);
      const { signal } = session.controller;
      try {
        const response = await rotateAdminToken(
          session.token,
          custom,
          AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        );
        if (response.status === 401) {
          clearSession(expired);
          throw new Error('管理员密钥已失效，请重新登录。');
        }
        if (response.status === 409) throw new Error('配置文件中的密钥已变更，请重启服务后登录。');
        if (response.status === 400) throw new Error(invalidKey);
        if (!response.ok) throw new Error('无法保存新密钥，请检查服务日志和配置目录权限。');
        const result = (await response.json()) as { token: string; session: string };
        if (signal.aborted) throw new Error('操作已取消。');
        session.controller.abort();
        saveSession(result.session);
        setSubmitting(false);
        setSession(sessionFor(result.session));
        initialize();
        return result.token;
      } catch (reason) {
        if (reason instanceof TypeError)
          throw new Error('未收到更换结果。若会话已失效，请尝试使用新密钥登录。');
        throw reason;
      } finally {
        changingSession.current = false;
        setRotating(false);
      }
    },
    [session, clearSession, initialize],
  );

  return {
    token,
    status,
    connectionError,
    mustChangeAdminKey,
    loginBusy,
    loginError,
    submitting,
    rotating,
    login,
    logout,
    rotate,
    refresh,
    sync,
    onUnauthorized,
  };
}
