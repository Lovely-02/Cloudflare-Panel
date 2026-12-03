import { useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Command, FileText, Globe2, LayoutDashboard, ListTree, LogOut, Menu, Moon, Network, RefreshCw, Search, Settings2, ShieldCheck, Sun, X, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DdnsStatus, PageId, ServiceState, Theme } from '../types';
import { Brand } from './Ambient';
import { StatusPill } from './UI';

interface NavItem { id: PageId; label: string; caption: string; icon: LucideIcon }
const navGroups: { label: string; items: NavItem[] }[] = [
  { label: '工作台', items: [
    { id: 'overview', label: '概览', caption: '运行状态与指标', icon: LayoutDashboard },
    { id: 'sync', label: 'DDNS 同步', caption: '动态域名与同步记录', icon: Activity },
  ] },
  { label: 'Cloudflare', items: [
    { id: 'dns', label: 'DNS 记录', caption: '管理域名解析', icon: ListTree },
    { id: 'tunnels', label: '隧道', caption: 'Tunnel 与路由', icon: Network },
    { id: 'hostnames', label: '自定义主机名', caption: '证书与回退源', icon: Globe2 },
  ] },
  { label: '系统', items: [
    { id: 'logs', label: '运行日志', caption: '应用日志与连接诊断', icon: FileText },
    { id: 'settings', label: '服务设置', caption: '同步与网络配置', icon: Settings2 },
    { id: 'security', label: '安全', caption: '管理员访问凭据', icon: ShieldCheck },
  ] },
];
const navItems = navGroups.flatMap(group => group.items);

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
  const commandInput = useRef<HTMLInputElement>(null);
  const commandPanel = useRef<HTMLDivElement>(null);
  const mobileSidebar = useRef<HTMLElement>(null);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setMobileOpen(false); setCommandOpen(value => !value); }
      if (event.key === 'Escape') { setCommandOpen(false); setMobileOpen(false); setQuery(''); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  const commands = useMemo(() => [
    ...navItems.map(item => ({ label: item.label, hint: item.caption, icon: item.icon, action: () => onNavigate(item.id), disabled: false })),
    { label: '立即同步所有记录', hint: 'DDNS 操作', icon: RefreshCw, action: onSync, disabled: !canSync || syncing },
    { label: theme === 'dark' ? '切换到浅色模式' : '切换到深色模式', hint: '外观', icon: theme === 'dark' ? Sun : Moon, action: onTheme, disabled: false },
    { label: '退出当前会话', hint: '会话', icon: LogOut, action: onLogout, disabled: false },
  ].filter(item => `${item.label} ${item.hint}`.toLowerCase().includes(query.trim().toLowerCase())), [query, onNavigate, onSync, canSync, syncing, theme, onTheme, onLogout]);

  useEffect(() => { document.querySelector('.workspace-scroll')?.scrollTo({ top: 0 }); }, [activePage]);
  useEffect(() => { setSelectedCommand(0); }, [query]);
  useEffect(() => { if (!commandOpen) setQuery(''); }, [commandOpen]);
  useEffect(() => {
    const panel = commandOpen ? commandPanel.current : mobileOpen ? mobileSidebar.current : null;
    if (!panel) return;
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      if (commandOpen) commandInput.current?.focus();
      else panel.querySelector<HTMLElement>('button')?.focus();
    }, 30);
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]')].filter(element => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = oldOverflow;
      document.removeEventListener('keydown', trapFocus);
      previous?.focus();
    };
  }, [commandOpen, mobileOpen]);
  useEffect(() => {
    document.getElementById(`command-option-${selectedCommand}`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedCommand]);

  const runCommand = (index: number) => {
    const command = commands[index];
    if (!command || command.disabled) return;
    command.action(); setCommandOpen(false); setQuery('');
  };
  const navigate = (page: PageId) => { onNavigate(page); setMobileOpen(false); };
  const refresh = async () => { setRefreshing(true); try { await onRefresh(); } finally { window.setTimeout(() => setRefreshing(false), 300); } };
  const active = navItems.find(item => item.id === activePage) ?? navItems[0];
  const activeGroup = navGroups.find(group => group.items.some(item => item.id === activePage))?.label;
  const sidebar = <Sidebar activePage={activePage} navigate={navigate} state={state} records={status?.records.length ?? 0} onLogout={onLogout} />;

  return <div className="app-stage">
    <aside className="desktop-sidebar">{sidebar}</aside>
    <AnimatePresence>{mobileOpen && <>
      <motion.button type="button" className="mobile-backdrop" aria-label="关闭导航" onClick={() => setMobileOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside ref={mobileSidebar} className="mobile-sidebar" role="dialog" aria-modal="true" aria-label="移动导航" initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
        <button type="button" className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="关闭导航"><X size={18} /></button>{sidebar}
      </motion.aside>
    </>}</AnimatePresence>
    <section className="workspace">
      <header className="workspace-toolbar" role="banner">
        <div className="toolbar-location">
          <button type="button" className="icon-button mobile-menu" aria-expanded={mobileOpen} aria-haspopup="dialog" onClick={() => setMobileOpen(true)} aria-label="打开导航"><Menu size={20} /></button>
          <span className="toolbar-page-icon"><active.icon size={17} /></span><span className="toolbar-breadcrumb">{activeGroup && <small>{activeGroup}</small>}<strong>{active.label}</strong></span>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="command-trigger" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={() => { setMobileOpen(false); setCommandOpen(true); }}><Search size={15} /><span>搜索页面或操作</span><kbd><Command size={11} />K</kbd></button>
          <span role="status" className={`connection-indicator ${state.tone === 'offline' ? 'offline' : ''}`}><i />{state.tone === 'offline' ? '已离线' : '已连接'}</span>
          <button type="button" className="icon-button" onClick={() => void refresh()} disabled={refreshing} aria-label="刷新状态" title="刷新状态"><RefreshCw size={17} className={refreshing ? 'spin' : ''} /></button>
          <button type="button" className="icon-button" onClick={onTheme} aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          <div className="admin-avatar" title="管理员">AD</div>
        </div>
      </header>
      <div className="workspace-scroll">{children}<footer className="workspace-footer" role="contentinfo"><span>Cloudflare Panel</span><span>{state.detail} · 自动刷新</span></footer></div>
    </section>
    <AnimatePresence>
      {commandOpen && <motion.div className="command-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={event => { if (event.target === event.currentTarget) setCommandOpen(false); }}>
        <motion.div ref={commandPanel} className="command-panel" role="dialog" onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setSelectedCommand(value => { for (let offset = 1; offset <= commands.length; offset += 1) { const next = (value + offset) % commands.length; if (!commands[next]?.disabled) return next; } return value; }); }
          if (event.key === 'ArrowUp') { event.preventDefault(); setSelectedCommand(value => { for (let offset = 1; offset <= commands.length; offset += 1) { const next = (value - offset + commands.length) % commands.length; if (!commands[next]?.disabled) return next; } return value; }); }
          if (event.key === 'Enter') { event.preventDefault(); runCommand(selectedCommand); }
        }} aria-modal="true" aria-label="命令面板" initial={{ opacity: 0, y: -12, scale: 0.99 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.16 }}>
          <div className="command-search"><Search size={19} /><input ref={commandInput} value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索页面或操作…" aria-label="搜索命令" aria-controls="command-results" aria-activedescendant={commands.length ? `command-option-${selectedCommand}` : undefined} aria-autocomplete="list" /><kbd>ESC</kbd></div>
          <div className="command-results" id="command-results" role="listbox" aria-label="可用命令"><span className="command-label" role="presentation">导航与操作</span>{commands.map((item, index) => <button type="button" role="option" aria-selected={selectedCommand === index} id={`command-option-${index}`} key={item.label} className={selectedCommand === index ? 'selected' : ''} disabled={item.disabled} onMouseEnter={() => setSelectedCommand(index)} onClick={() => runCommand(index)}><span><item.icon size={17} /></span><strong>{item.label}</strong><small>{item.hint}</small>{selectedCommand === index && <kbd>↵</kbd>}</button>)}{commands.length === 0 && <p className="command-empty" role="status">没有匹配的页面或操作</p>}</div>
          <footer role="none"><span><kbd>↑</kbd><kbd>↓</kbd> 浏览</span><span><kbd>↵</kbd> 选择</span><span><kbd>esc</kbd> 关闭</span></footer>
        </motion.div>
      </motion.div>}
    </AnimatePresence>
  </div>;
}

function Sidebar({ activePage, navigate, state, records, onLogout }: { activePage: PageId; navigate: (page: PageId) => void; state: ServiceState; records: number; onLogout: () => void }) {
  return <div className="sidebar-inner">
    <button className="sidebar-brand" onClick={() => navigate('overview')} title="返回概览"><Brand /></button>
    <nav className="sidebar-nav" aria-label="主导航">{navGroups.map(group => <div className="sidebar-group" key={group.label}><div className="sidebar-section-label">{group.label}</div>{group.items.map(item => <button key={item.id} className={activePage === item.id ? 'active' : ''} onClick={() => navigate(item.id)} aria-current={activePage === item.id ? 'page' : undefined} title={item.caption}>
      {activePage === item.id && <motion.span className="nav-active-bg" layoutId="nav-active" transition={{ duration: 0.18 }} />}
      <item.icon size={18} /><span>{item.label}</span>{item.id === 'sync' && records > 0 && <b className="nav-count">{records}</b>}
    </button>)}</div>)}</nav>
    <div className="sidebar-spacer" />
    <div className="sidebar-network-card"><div className={`service-symbol service-${state.tone}`}><Activity size={17} /></div><div><strong>Cloudflare 状态</strong><StatusPill tone={state.tone} label={state.label} pulse={state.tone === 'syncing'} /></div></div>
    <div className="sidebar-profile"><div className="admin-avatar">AD</div><div><strong>Administrator</strong><span>系统管理员</span></div><button className="icon-button" onClick={onLogout} aria-label="退出登录" title="退出登录"><LogOut size={16} /></button></div>
  </div>;
}

export function SyncButton({ syncing, disabled, onClick, children = '立即同步' }: { syncing: boolean; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  return <button type="button" className="button button-primary sync-button" disabled={disabled || syncing} onClick={onClick}>{syncing ? <RefreshCw className="spin" size={17} /> : <Zap size={17} />}{syncing ? '正在同步…' : children}</button>;
}
