import { useCallback, useEffect, useState } from 'react';

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// A partial write can require reloading even when the operation reports an error.
type RefreshPolicy = 'success' | 'always' | 'never';

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = data !== null && !loading && !loadError && !busy;

  const reload = useCallback(() => {
    setLoading(true);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    async function read() {
      try {
        const result = await load(signal);
        if (signal.aborted) return;
        setData(result);
        setLoadError('');
      } catch (error) {
        if (!signal.aborted) setLoadError(errorMessage(error));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [load, revision]);

  async function perform(operation: () => Promise<string | void>, refresh: RefreshPolicy = 'success') {
    if (!ready) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const message = await operation();
      if (message) setNotice(message);
      if (refresh !== 'never') reload();
    } catch (error) {
      setActionError(errorMessage(error));
      if (refresh === 'always') reload();
    } finally {
      setBusy(false);
    }
  }

  return { data, ready, loading, busy, loadError, actionError, setActionError, notice, reload, perform };
}
