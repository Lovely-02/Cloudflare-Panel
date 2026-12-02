import { useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Command, Globe2, LayoutDashboard, ListTree, LogOut, Menu, Moon, RefreshCw, Search, Settings2, ShieldCheck, Sun, X, Zap } from 'lucide-react';
import type { DdnsStatus, PageId, ServiceState, Theme } from '../types';
import { Brand, TrafficLights } from './Ambient';
import { StatusPill } from './UI';

const navItems: { id: PageId; label: string; caption: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: '网络概览', caption: 'Overview', icon: LayoutDashboard },
  { id: 'records', label: 'DNS 记录', caption: 'DNS Records', icon: ListTree },
  { id: 'settings', label: '服务配置', caption: 'Settings', icon: Settings2 },
  { id: 'security', label: '安全中心', caption: 'Security', icon: ShieldCheck },
];

interface ShellProps extends PropsWithChildren {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  theme: Theme;
  onTheme: () => void;
  onLogout: () => void;
  onSync: () => void;
  onRefresh: () => Promise<void>;
  status: DdnsStatus | null;
  state: ServiceState;
  canSync: boolean;
  syncing: boolean;
}

export function Shell({ children, activePage, onNavigate, theme, onTheme, onLogout, onSync, onRefresh, status, state, canSync, syncing }: ShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedCommand, setSelectedCommand] = useState(0);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen(value => !value); }
      if (event.key === 'Escape') { setCommandOpen(false); setMobileOpen(false); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  const commands = useMemo(() => [
    ...navItems.map(item => ({ label: `前往${item.label}`, hint: item.caption, icon: item.icon, action: () => onNavigate(item.id) })),
    { label: '立即同步所有记录', hint: 'Action', icon: RefreshCw, action: onSync, disabled: !canSync || syncing },
    { label: theme === 'dark' ? '切换到浅色模式' : '切换到深色模式', hint: 'Appearance', icon: theme === 'dark' ? Sun : Moon, action: onTheme },
    { label: '退出当前会话', hint: 'Session', icon: LogOut, action: onLogout },
  ].filter(item => item.label.toLowerCase().includes(query.toLowerCase())), [query, onNavigate, onSync, canSync, syncing, theme, onTheme, onLogout]);
  useEffect(() => { document.querySelector('.workspace-scroll')?.scrollTo({ top: 0 }); }, [activePage]);
  useEffect(() => { setSelectedCommand(0); }, [query]);
  const runCommand = (index: number) => { const command = commands[index]; if (!command || ('disabled' in command && command.disabled)) return; command.action(); setCommandOpen(false); setQuery(''); };
  const navigate = (page: PageId) => { onNavigate(page); setMobileOpen(false); };
  const refresh = async () => { setRefreshing(true); await onRefresh(); window.setTimeout(() => setRefreshing(false), 450); };
  const active = navItems.find(item => item.id === activePage)!;
  const sidebar = <Sidebar activePage={activePage} navigate={navigate} state={state} records={status?.records.length ?? 0} onLogout={onLogout} />;
  return (
    <div className="app-stage">
      <div className="app-window">
        <header className="window-titlebar"><TrafficLights /><span><Globe2 size={12} /> 云团 · Network Console</span><span className="titlebar-secure"><i /> SECURE SESSION</span></header>
        <aside className="desktop-sidebar">{sidebar}</aside>
        <AnimatePresence>{mobileOpen && <><motion.button className="mobile-backdrop" aria-label="关闭导航" onClick={() => setMobileOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /><motion.aside className="mobile-sidebar" initial={{ x: -280 }} animate={{ x: 0 }} exit={{ x: -280 }} transition={{ type: 'spring', stiffness: 360, damping: 34 }}><button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="关闭导航"><X size={18} /></button>{sidebar}</motion.aside></>}</AnimatePresence>
        <section className="workspace">
          <header className="workspace-toolbar">
            <div className="toolbar-location"><button className="icon-button mobile-menu" onClick={() => setMobileOpen(true)} aria-label="打开导航"><Menu size={19} /></button><active.icon size={17} /><span>控制中心</span><b>/</b><strong>{active.label}</strong></div>
            <div className="toolbar-actions">
              <button className="command-trigger" onClick={() => setCommandOpen(true)}><Search size={15} /><span>搜索或执行命令</span><kbd><Command size={11} />K</kbd></button>
              <button className="icon-button" onClick={refresh} aria-label="刷新状态" title="刷新状态"><RefreshCw size={17} className={refreshing ? 'spin' : ''} /></button>
              <button className="icon-button" onClick={onTheme} aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
              <div className="admin-avatar" title="管理员">AD</div>
            </div>
          </header>
          <div className="workspace-scroll">{children}<footer className="workspace-footer"><span>云团 DDNS · 智能网络基础设施</span><span><i className={state.tone === 'offline' ? 'offline' : ''} />{state.tone === 'offline' ? '服务离线' : '服务已连接'} · 每 4 秒刷新</span></footer></div>
        </section>
      </div>
      <AnimatePresence>
        {commandOpen && <motion.div className="command-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={event => { if (event.target === event.currentTarget) setCommandOpen(false); }}>
          <motion.div className="command-panel" role="dialog" onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setSelectedCommand(value => Math.min(value + 1, commands.length - 1)); } if (event.key === 'ArrowUp') { event.preventDefault(); setSelectedCommand(value => Math.max(value - 1, 0)); } if (event.key === 'Enter') { event.preventDefault(); runCommand(selectedCommand); } }} aria-modal="true" aria-label="命令面板" initial={{ opacity: 0, y: -18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.98 }}>
            <div className="command-search"><Search size={19} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索页面或执行命令…" /><kbd>ESC</kbd></div>
            <div className="command-results"><span className="command-label">快速操作</span>{commands.map((item, index) => <button key={item.label} className={selectedCommand === index ? 'selected' : ''} disabled={'disabled' in item && item.disabled} onMouseEnter={() => setSelectedCommand(index)} onClick={() => runCommand(index)}><span><item.icon size={17} /></span><strong>{item.label}</strong><small>{item.hint}</small>{index === 0 && <kbd>↵</kbd>}</button>)}{commands.length === 0 && <p className="command-empty">没有匹配的命令</p>}</div>
            <footer><span><kbd>↑</kbd><kbd>↓</kbd> 浏览</span><span><kbd>↵</kbd> 选择</span><span><kbd>esc</kbd> 关闭</span></footer>
          </motion.div>
        </motion.div>}
      </AnimatePresence>
    </div>
  );
}

function Sidebar({ activePage, navigate, state, records, onLogout }: { activePage: PageId; navigate: (page: PageId) => void; state: ServiceState; records: number; onLogout: () => void }) {
  return <div className="sidebar-inner">
    <button className="sidebar-brand" onClick={() => navigate('overview')} aria-label="返回网络概览"><Brand /></button>
    <div className="sidebar-section-label">WORKSPACE</div>
    <nav className="sidebar-nav" aria-label="主导航">{navItems.map(item => <button key={item.id} className={activePage === item.id ? 'active' : ''} onClick={() => navigate(item.id)} aria-current={activePage === item.id ? 'page' : undefined}>{activePage === item.id && <motion.span className="nav-active-bg" layoutId="nav-active" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}<item.icon size={18} /><span className="nav-copy"><strong>{item.label}</strong><small>{item.caption}</small></span>{item.id === 'records' && <b className="nav-count">{records}</b>}</button>)}</nav>
    <div className="sidebar-spacer" />
    <div className="sidebar-network-card"><div className="mini-radar"><span /><i /><b /></div><div><strong>网络引擎</strong><StatusPill tone={state.tone} label={state.label} pulse={state.tone === 'syncing'} /></div></div>
    <div className="sidebar-profile"><div className="admin-avatar">AD</div><div><strong>Administrator</strong><span>系统管理员</span></div><button className="icon-button" onClick={onLogout} aria-label="退出登录" title="退出登录"><LogOut size={16} /></button></div>
    <div className="sidebar-version"><span>DDNS-RS</span><span>v0.0.3</span></div>
  </div>;
}

export function SyncButton({ syncing, disabled, onClick, children = '立即同步' }: { syncing: boolean; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  return <motion.button whileHover={disabled || syncing ? undefined : { y: -2 }} whileTap={disabled || syncing ? undefined : { scale: 0.97 }} className="button button-primary sync-button" disabled={disabled || syncing} onClick={onClick}>{syncing ? <RefreshCw className="spin" size={17} /> : <Zap size={17} />}{syncing ? '正在同步' : children}</motion.button>;
}

