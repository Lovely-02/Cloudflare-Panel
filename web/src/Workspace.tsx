import './styles/dialogs.css';
import './styles/shell.css';
import './styles/records.css';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, Cloud } from 'lucide-react';
import { Shell } from './components/Shell';
import { Modal, PageHeading } from './components/UI';
import { useNavigation } from './hooks/useNavigation';
import { isSessionPersistent } from './lib/api';
import type { DdnsStatus, Notify, Theme } from './types';

const Overview = lazy(() => import('./pages/Overview').then((m) => ({ default: m.Overview })));
const Records = lazy(() => import('./pages/Records').then((m) => ({ default: m.Records })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const CloudflareSetup = lazy(() =>
  import('./pages/settings/CloudflareSetup').then((m) => ({ default: m.CloudflareSetup })),
);
const Operations = lazy(() => import('./pages/Operations').then((m) => ({ default: m.Operations })));
const Security = lazy(() => import('./pages/Security').then((m) => ({ default: m.Security })));
const CloudDns = lazy(() => import('./pages/CloudDns').then((m) => ({ default: m.CloudDns })));
const CustomHostnames = lazy(() =>
  import('./pages/CustomHostnames').then((m) => ({ default: m.CustomHostnames })),
);
const Tunnels = lazy(() => import('./pages/Tunnels').then((m) => ({ default: m.Tunnels })));
const PrivateRoutes = lazy(() => import('./pages/PrivateRoutes').then((m) => ({ default: m.PrivateRoutes })));
const TunnelRoutes = lazy(() => import('./pages/TunnelRoutes').then((m) => ({ default: m.TunnelRoutes })));

interface ApiProps {
  token: string;
  onUnauthorized: () => void;
}

interface WorkspaceProps extends ApiProps {
  theme: Theme;
  onTheme: () => void;
  status: DdnsStatus;
  connectionError: string;
  submitting: boolean;
  rotating: boolean;
  onSync: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
  onRotate: (custom: string | null) => Promise<string>;
  notify: Notify;
}

export default function Workspace({
  token,
  onUnauthorized,
  theme,
  onTheme,
  status,
  connectionError,
  submitting,
  rotating,
  onSync,
  onRefresh,
  onLogout,
  onRotate,
  notify,
}: WorkspaceProps) {
  const { activePage, navigate, setSettingsDirty, pending, confirmNavigation, cancelNavigation } =
    useNavigation(onLogout);
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const openSetup = useCallback(() => setSetupOpen(true), []);
  const syncing = submitting || status.running;
  const api = { token, onUnauthorized };
  const syncProps = {
    ...api,
    status,
    connectionError,
    syncing: submitting,
    onSync,
    onSetup: openSetup,
    notify,
  };
  const setup = { configured: status.cloudflare_configured, onSetup: openSetup };

  function setupSaved() {
    notify('success', 'Cloudflare 已连接', '配置已保存，同步服务已启动。');
    setSettingsRevision((value) => value + 1);
    void onRefresh();
  }

  function renderPage() {
    switch (activePage) {
      case 'overview':
        return <Overview {...syncProps} onNavigate={navigate} />;
      case 'sync':
        return <Records {...syncProps} />;
      case 'settings':
        return (
          <Settings
            key={settingsRevision}
            adminToken={token}
            status={status}
            onUnauthorized={onUnauthorized}
            onSaved={onRefresh}
            onSetup={openSetup}
            notify={notify}
            onDirtyChange={setSettingsDirty}
          />
        );
      case 'logs':
        return <Operations {...api} />;
      case 'security':
        return (
          <Security
            persistent={isSessionPersistent(token)}
            rotating={rotating}
            onRotate={onRotate}
            notify={notify}
          />
        );
      case 'dns':
        return (
          <ResourcePage
            {...setup}
            title="DNS 记录"
            description="查看、筛选并编辑当前 Zone 中的 Cloudflare 解析记录。"
          >
            <CloudDns {...api} />
          </ResourcePage>
        );
      case 'hostnames':
        return (
          <ResourcePage
            {...setup}
            title="自定义主机名"
            description="管理 SaaS 主机名、证书验证状态与回退源。"
          >
            <CustomHostnames {...api} />
          </ResourcePage>
        );
      case 'tunnels':
        return <TunnelWorkspace {...api} {...setup} />;
    }
  }

  return (
    <Shell
      activePage={activePage}
      onNavigate={navigate}
      theme={theme}
      onTheme={onTheme}
      onLogout={() => navigate('logout')}
      onSync={onSync}
      onRefresh={onRefresh}
      recordCount={status.records.length}
      offline={!!connectionError}
      canSync={status.cloudflare_configured && !connectionError && !syncing}
    >
      <div key={activePage} className="page-transition">
        <Suspense fallback={<PageLoading />}>{renderPage()}</Suspense>
      </div>
      {setupOpen && (
        <Suspense
          fallback={
            <Modal open title="连接 Cloudflare" onClose={() => setSetupOpen(false)}>
              <PageLoading />
            </Modal>
          }
        >
          <CloudflareSetup
            open
            onClose={() => setSetupOpen(false)}
            adminToken={token}
            status={status}
            onSaved={setupSaved}
            onUnauthorized={onUnauthorized}
          />
        </Suspense>
      )}
      <Modal
        open={pending !== null}
        onClose={cancelNavigation}
        title="放弃未保存的修改？"
        description="当前设置尚未应用，离开后这些修改将丢失。"
        footer={
          <>
            <button className="button button-secondary" onClick={cancelNavigation}>
              继续编辑
            </button>
            <button className="button button-danger" onClick={confirmNavigation}>
              放弃并离开
            </button>
          </>
        }
      >
        <p className="confirm-detail">如需保留修改，请返回设置页并点击“保存并应用”。</p>
      </Modal>
    </Shell>
  );
}

function PageLoading() {
  return (
    <div role="status" className="loading-state">
      <span className="loader-orbit" />
      正在加载…
    </div>
  );
}

interface SetupProps {
  configured: boolean;
  onSetup: () => void;
}

interface ResourceProps extends SetupProps {
  title: string;
  description: string;
  children: ReactNode;
}

function ResourcePage({ title, description, children, configured, onSetup }: ResourceProps) {
  return (
    <main className="page">
      <PageHeading title={title} description={description} />
      {configured ? (
        children
      ) : (
        <section className="panel setup-required">
          <span className="empty-icon">
            <Cloud size={25} />
          </span>
          <h2>连接 Cloudflare 后继续</h2>
          <p>请先配置 API Token 与同步域名，并为所需功能授予相应权限。</p>
          <button className="button button-primary" onClick={onSetup}>
            配置 Cloudflare
            <ArrowRight size={16} />
          </button>
        </section>
      )}
    </main>
  );
}

interface SelectedTunnel {
  id: string;
  name: string;
  mode: 'public' | 'private';
}

function TunnelWorkspace({ token, onUnauthorized, ...setup }: ApiProps & SetupProps) {
  const [selected, setSelected] = useState<SelectedTunnel | null>(null);
  const Routes = selected?.mode === 'private' ? PrivateRoutes : TunnelRoutes;
  return (
    <ResourcePage
      {...setup}
      title={selected?.name ?? 'Cloudflare 隧道'}
      description={
        selected ? '配置此隧道的访问路由与源站服务。' : '创建连接器，并管理公开主机名与私有网络路由。'
      }
    >
      {selected ? (
        <Routes
          key={selected.id}
          token={token}
          tunnel={selected}
          onBack={() => setSelected(null)}
          onUnauthorized={onUnauthorized}
        />
      ) : (
        <Tunnels
          token={token}
          onUnauthorized={onUnauthorized}
          onConfigure={(tunnel, mode) => setSelected({ ...tunnel, mode })}
        />
      )}
    </ResourcePage>
  );
}
