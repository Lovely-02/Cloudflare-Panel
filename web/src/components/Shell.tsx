import { useEffect, useRef, useState } from 'react';
import { ChevronRight, LogOut, Menu, PanelLeft, RefreshCw, Search, UserRound, X } from 'lucide-react';
import type { PageId } from '../types';
import { Brand, ThemeButton } from './Brand';
import { CommandPalette } from './CommandPalette';
import { Dialog } from './Dialog';
import { navGroups, navItems, type ShellProps } from './navigation';

export function Shell(props: ShellProps) {
  const { activePage, onNavigate, theme, onTheme, onRefresh, children } = props;
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const group = navGroups.find((g) => g.items.some((item) => item.id === activePage));
  const active = navItems.find((item) => item.id === activePage)!;

  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    document.title = active.label + ' · Cloudflare Panel';
    return () => {
      document.title = 'Cloudflare Panel';
    };
  }, [active]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('.modal-dialog[open]')) return;
      event.preventDefault();
      setDrawer(false);
      setSearch((open) => !open);
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  async function refresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  function navigate(page: PageId) {
    setDrawer(false);
    onNavigate(page);
  }

  const sidebar = <Sidebar {...props} onNavigate={navigate} />;
  return (
    <div className={`app-stage ${collapsed ? 'is-compact' : ''}`}>
      <aside className="desktop-sidebar">{sidebar}</aside>
      {drawer && (
        <Dialog className="mobile-sidebar" aria-label="移动导航" onClose={() => setDrawer(false)}>
          <button className="icon-button mobile-close" onClick={() => setDrawer(false)} aria-label="关闭导航">
            <X size={18} />
          </button>
          {sidebar}
        </Dialog>
      )}
      <section className="workspace">
        <header className="workspace-toolbar">
          <button
            className="icon-button mobile-menu"
            aria-haspopup="dialog"
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
            aria-label="打开导航"
          >
            <Menu size={20} />
          </button>
          <button
            className="icon-button desktop-menu"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? '展开导航' : '折叠导航'}
          >
            <PanelLeft size={18} />
          </button>
          <div className="breadcrumb">
            <span>{group?.label}</span>
            <ChevronRight size={14} />
            <strong>{active.label}</strong>
          </div>
          <button
            className="command-trigger"
            aria-label="搜索页面或操作"
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => setSearch(true)}
          >
            <Search size={16} />
            <span>搜索页面或操作</span>
            <kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <button
            className="icon-button"
            onClick={refresh}
            disabled={refreshing}
            aria-label="刷新状态"
            title="刷新状态"
          >
            <RefreshCw size={17} className={refreshing ? 'spin' : ''} />
          </button>
          <ThemeButton theme={theme} onTheme={onTheme} />
        </header>
        <div ref={scroll} className="workspace-scroll">
          {children}
        </div>
      </section>
      {search && <CommandPalette {...props} onClose={() => setSearch(false)} />}
    </div>
  );
}

function Sidebar({ activePage, onNavigate, offline, recordCount, onLogout }: ShellProps) {
  return (
    <div className="sidebar-inner">
      <button className="sidebar-brand" onClick={() => onNavigate('overview')} aria-label="返回概览">
        <Brand />
      </button>
      <nav aria-label="主导航">
        {navGroups.map((group) => (
          <div className="sidebar-group" key={group.label}>
            <div className="group-label">{group.label}</div>
            {group.items.map((item) => (
              <button
                key={item.id}
                onClick={() => onNavigate(item.id)}
                aria-current={activePage === item.id ? 'page' : undefined}
                title={item.label}
                aria-label={item.label}
              >
                <item.icon size={18} />
                <span>{item.label}</span>
                {item.id === 'sync' && recordCount > 0 && <b className="nav-count">{recordCount}</b>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-profile">
        <div className="admin-avatar">
          <UserRound size={19} />
        </div>
        <div>
          <strong>管理员</strong>
          <small role="status" className={offline ? 'offline' : ''}>
            {offline ? '服务离线' : '服务在线'}
          </small>
        </div>
        <button className="icon-button" onClick={onLogout} aria-label="退出登录" title="退出登录">
          <LogOut size={17} />
        </button>
      </div>
    </div>
  );
}
