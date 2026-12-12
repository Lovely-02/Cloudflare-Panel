import type { PropsWithChildren } from 'react';
import {
  Activity,
  FileText,
  Globe2,
  LayoutDashboard,
  ListTree,
  Network,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PageId, Theme } from '../types';
interface NavItem {
  id: PageId;
  label: string;
  caption: string;
  icon: LucideIcon;
}
export const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: '工作台',
    items: [
      { id: 'overview', label: '概览', caption: '运行状态与指标', icon: LayoutDashboard },
      { id: 'sync', label: 'DDNS 同步', caption: '动态域名与同步记录', icon: Activity },
    ],
  },
  {
    label: 'Cloudflare',
    items: [
      { id: 'dns', label: 'DNS 记录', caption: '管理域名解析', icon: ListTree },
      { id: 'tunnels', label: '隧道', caption: 'Tunnel 与路由', icon: Network },
      { id: 'hostnames', label: '自定义主机名', caption: '证书与回退源', icon: Globe2 },
    ],
  },
  {
    label: '系统',
    items: [
      { id: 'logs', label: '运行日志', caption: '应用日志与连接诊断', icon: FileText },
      { id: 'settings', label: '服务设置', caption: '同步与网络配置', icon: Settings2 },
      { id: 'security', label: '安全', caption: '管理员访问凭据', icon: ShieldCheck },
    ],
  },
];
export const navItems = navGroups.flatMap((group) => group.items);

export interface ShellProps extends PropsWithChildren {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  theme: Theme;
  onTheme: () => void;
  onLogout: () => void;
  onSync: () => void;
  onRefresh: () => Promise<void>;
  recordCount: number;
  offline: boolean;
  canSync: boolean;
}
