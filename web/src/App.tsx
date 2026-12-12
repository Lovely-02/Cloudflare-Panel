import { Component, lazy, memo, Suspense } from 'react';
import type { PropsWithChildren } from 'react';
import { Login } from './components/Login';
import { ConfirmProvider, ToastViewport } from './components/UI';
import { useSession } from './hooks/useSession';
import { useTheme } from './hooks/useTheme';
import { useToasts } from './hooks/useToasts';

const Workspace = memo(lazy(() => import('./Workspace')));

// A running server can be upgraded while the browser still references the previous build's chunks.
class WorkspaceBoundary extends Component<PropsWithChildren> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page">
        <section role="alert" className="panel setup-required">
          <h2>无法显示页面</h2>
          <p>请检查与面板的连接，或刷新以加载最新版本。</p>
          <button className="button button-primary" onClick={() => location.reload()}>
            重新加载
          </button>
        </section>
      </main>
    );
  }
}

export default function App() {
  const appearance = useTheme();
  const { toasts, notify, dismiss, clearToasts } = useToasts();
  const {
    token,
    status,
    connectionError,
    mustChangeAdminKey,
    loginBusy,
    loginError,
    submitting,
    rotating,
    login,
    logout,
    rotate,
    refresh,
    sync,
    onUnauthorized,
  } = useSession(notify, clearToasts);

  const loginScreen = (
    <Login
      {...appearance}
      busy={loginBusy || !!token}
      restoring={!!token}
      onLogin={login}
      error={token ? connectionError : loginError}
      onRetry={token && connectionError ? refresh : undefined}
    />
  );

  function renderScreen() {
    if (!token) return loginScreen;
    if (mustChangeAdminKey) {
      return (
        <Login
          {...appearance}
          key="initialize"
          busy={rotating}
          restoring={false}
          error={connectionError}
          onLogin={login}
          onInitialize={rotate}
        />
      );
    }
    if (!status) return loginScreen;
    return (
      <WorkspaceBoundary>
        <Suspense fallback={loginScreen}>
          <ConfirmProvider>
            <Workspace
              {...appearance}
              token={token}
              status={status}
              connectionError={connectionError}
              submitting={submitting}
              rotating={rotating}
              onSync={sync}
              onRefresh={refresh}
              onLogout={logout}
              onRotate={rotate}
              onUnauthorized={onUnauthorized}
              notify={notify}
            />
          </ConfirmProvider>
        </Suspense>
      </WorkspaceBoundary>
    );
  }

  return (
    <>
      {renderScreen()}
      <ToastViewport toasts={toasts} dismiss={dismiss} />
    </>
  );
}
