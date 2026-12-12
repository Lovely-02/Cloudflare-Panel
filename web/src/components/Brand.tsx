import { Moon, Sun } from 'lucide-react';
import type { Theme } from '../types';

export function Brand() {
  return (
    <span className="brand">
      <svg width="39" height="32" viewBox="0 0 44 32" fill="none" aria-hidden="true">
        <path
          fill="var(--brand)"
          d="M11 29C-1 29-2.4 12.8 8.8 11a13 13 0 0 1 25.3 1.2A8.5 8.5 0 0 1 34 29z"
        />
        <path
          d="M3 22h13l4-7 4 10 3-5h16"
          stroke="white"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <span>Cloudflare Panel</span>
    </span>
  );
}

export function ThemeButton({ theme, onTheme }: { theme: Theme; onTheme: () => void }) {
  const label = theme === 'dark' ? '切换浅色模式' : '切换深色模式';
  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      onClick={onTheme}
      aria-label={label}
      title={label}
    >
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
