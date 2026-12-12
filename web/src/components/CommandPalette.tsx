import { useState, useEffect, type KeyboardEvent } from 'react';
import { CornerDownLeft, LogOut, Moon, RefreshCw, Search, Sun } from 'lucide-react';
import { Dialog } from './Dialog';
import { navItems, type ShellProps } from './navigation';

type CommandProps = Pick<
  ShellProps,
  'theme' | 'onNavigate' | 'onSync' | 'canSync' | 'onLogout' | 'onTheme'
> & {
  onClose: () => void;
};

export function CommandPalette({
  theme,
  onNavigate,
  onSync,
  canSync,
  onLogout,
  onTheme,
  onClose,
}: CommandProps) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const needle = query.trim().toLowerCase();
  const actions = [
    ...navItems.map((item) => ({ ...item, action: () => onNavigate(item.id) })),
    ...(canSync
      ? [{ label: '立即同步所有记录', caption: 'DDNS 操作', icon: RefreshCw, action: onSync }]
      : []),
    {
      label: theme === 'dark' ? '切换到浅色模式' : '切换到深色模式',
      caption: '外观',
      icon: theme === 'dark' ? Sun : Moon,
      action: onTheme,
    },
    { label: '退出登录', caption: '当前会话', icon: LogOut, action: onLogout },
  ].filter((item) => `${item.label} ${item.caption}`.toLowerCase().includes(needle));
  const selected = Math.min(index, actions.length - 1);

  useEffect(() => {
    document.getElementById(`action-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  function run(i: number) {
    onClose();
    actions[i].action();
  }

  function keydown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || selected === -1) return;
    if (event.key === 'Enter') run(selected);
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((selected + step + actions.length) % actions.length);
    }
  }

  return (
    <Dialog className="command-panel" aria-label="命令面板" onClose={onClose}>
      <div className="command-search">
        <Search size={19} />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={keydown}
          placeholder="搜索页面或操作…"
          aria-label="搜索命令"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-activedescendant={selected >= 0 ? `action-${selected}` : undefined}
          aria-autocomplete="list"
        />
        <button onClick={onClose} aria-label="关闭搜索">
          <kbd>Esc</kbd>
        </button>
      </div>
      <div className="command-results" id="command-results" role="listbox" aria-label="可用命令">
        {actions.map((item, i) => (
          <button
            key={item.label}
            role="option"
            aria-selected={i === selected}
            id={`action-${i}`}
            onClick={() => run(i)}
            onMouseMove={() => setIndex(i)}
            tabIndex={-1}
          >
            <item.icon size={17} />
            {item.label}
            <small>{item.caption}</small>
            {i === selected && <CornerDownLeft size={14} />}
          </button>
        ))}
        {!actions.length && <p role="status">没有匹配的页面或操作</p>}
      </div>
    </Dialog>
  );
}
