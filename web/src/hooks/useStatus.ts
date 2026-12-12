import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { fetchStatus } from '../lib/api';
import type { DdnsStatus } from '../types';

const pollInterval = 4000;

export function useStatus(token: string | null, onUnauthorized: () => void) {
  const [status, setStatus] = useState<DdnsStatus | null>(null);
  const [connectionError, setConnectionError] = useState('');
  const [mustChangeAdminKey, setMustChangeAdminKey] = useState(false);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  const refresh = useCallback(async () => {
    await refreshRef.current?.();
  }, []);

  // Login can supply a fresh snapshot. Keep it on key rotation so the security page stays mounted.
  const initialize = useCallback((snapshot?: DdnsStatus | null, mustChange = false) => {
    if (snapshot !== undefined) setStatus(snapshot);
    setMustChangeAdminKey(mustChange);
    setConnectionError('');
  }, []);

  const currentSnapshot = useEffectEvent(() => status);
  useEffect(() => {
    if (!token) return initialize(null);
    if (mustChangeAdminKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    const snapshot = currentSnapshot();
    let previous = snapshot ? JSON.stringify(snapshot) : null;
    let timer: number | undefined;
    let pending: Promise<void> | undefined;

    function schedule() {
      if (!signal.aborted && !document.hidden) timer = window.setTimeout(poll, pollInterval);
    }

    async function load(activeToken: string) {
      try {
        const response = await fetchStatus(
          activeToken,
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        );
        if (signal.aborted) return;
        if (response.status === 401) return onUnauthorized();
        if (response.status === 428) {
          initialize(null, true);
          return;
        }
        if (!response.ok) throw new Error('status');
        const body = await response.text();
        if (signal.aborted) return;
        // Stable responses need neither JSON parsing nor a new React state object.
        if (body !== previous) {
          setStatus(JSON.parse(body) as DdnsStatus);
          previous = body;
        }
        setConnectionError('');
      } catch {
        if (!signal.aborted) setConnectionError('面板暂时无法连接服务，正在自动重试。');
      }
    }

    function poll() {
      if (pending) return pending;
      if (!token || signal.aborted) return Promise.resolve();
      clearTimeout(timer);
      pending = load(token).finally(() => {
        pending = undefined;
        schedule();
      });
      return pending;
    }

    function followVisibility() {
      if (document.hidden) clearTimeout(timer);
      else void poll();
    }

    refreshRef.current = poll;
    document.addEventListener('visibilitychange', followVisibility);
    if (snapshot) schedule();
    else if (!document.hidden) void poll();
    return () => {
      refreshRef.current = null;
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', followVisibility);
    };
  }, [token, mustChangeAdminKey, onUnauthorized, initialize]);

  return { status, connectionError, mustChangeAdminKey, initialize, refresh };
}
