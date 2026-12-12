import { useCallback, useEffect, useState } from 'react';
import { navItems } from '../components/navigation';
import type { PageId } from '../types';

function pageFromHash(): PageId {
  const page = location.hash.replace(/^#\/?/u, '');
  if (page === 'sync/history') return 'sync';
  return navItems.find((item) => item.id === page)?.id ?? 'overview';
}

function pushPage(page: PageId) {
  if (location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
}

type Destination = PageId | 'logout';

export function useNavigation(onLogout: () => void) {
  const [activePage, setActivePage] = useState(pageFromHash);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pending, setPending] = useState<Destination | null>(null);
  const guardSettings = activePage === 'settings' && settingsDirty;

  const visit = useCallback(
    (destination: Destination) => {
      if (destination === 'logout') return onLogout();
      pushPage(destination);
      setActivePage(destination);
    },
    [onLogout],
  );

  const navigate = useCallback(
    (destination: Destination) => {
      if (guardSettings && destination !== 'settings') setPending(destination);
      else visit(destination);
    },
    [guardSettings, visit],
  );

  useEffect(() => {
    if (!location.hash) history.replaceState(null, '', '#overview');
    function followHash() {
      const target = pageFromHash();
      if (guardSettings && target !== 'settings') {
        // The browser has already moved. Keep the form mounted until the user decides.
        setPending(target);
      } else {
        setPending(null);
        setActivePage(target);
      }
    }
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, [guardSettings]);

  function confirmNavigation() {
    if (pending) visit(pending);
    setPending(null);
  }

  function cancelNavigation() {
    pushPage(activePage);
    setPending(null);
  }

  return { activePage, navigate, setSettingsDirty, pending, confirmNavigation, cancelNavigation };
}
