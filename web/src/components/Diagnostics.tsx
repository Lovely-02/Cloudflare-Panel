import { useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { authHeaders } from '../lib/api';

interface Connections {
  sources: { host: string; ipv4: string | null; error: string | null }[];
  zone_access: boolean;
  zone_configured: boolean;
}
interface WebhookCheck {
  delivered: boolean;
  status: number | null;
}

export function Diagnostics({ token, onUnauthorized }: { token: string; onUnauthorized: () => void }) {
  const [connections, setConnections] = useState<Connections | null>(null);
  const [checking, setChecking] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [sending, setSending] = useState(false);
  const [delivery, setDelivery] = useState('');

  async function checkConnections() {
    setChecking(true);
    setConnectionError('');
    setConnections(null);
    try {
      const response = await fetch('/api/diagnostics/connections', {
        method: 'POST',
        headers: authHeaders(token),
        signal: AbortSignal.timeout(25000),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) throw new Error('connections');
      setConnections(await response.json());
    } catch {
      setConnectionError('无法完成连接诊断，请重试。');
    } finally {
      setChecking(false);
    }
  }

  async function testWebhook() {
    setSending(true);
    setDelivery('');
    try {
      const response = await fetch('/api/diagnostics/webhook', {
        method: 'POST',
        headers: authHeaders(token),
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (response.status === 409) {
        setDelivery('请先在服务设置中保存 Webhook 地址。');
        return;
      }
      if (!response.ok) throw new Error('webhook');
      const result: WebhookCheck = await response.json();
      if (result.delivered) setDelivery('测试通知已送达（HTTP ' + result.status + '）。');
      else if (result.status !== null) setDelivery('接收方拒绝了测试通知（HTTP ' + result.status + '）。');
      else setDelivery('无法连接到 Webhook，请检查地址和服务端网络。');
    } catch {
      setDelivery('无法完成测试，请重试。');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel diagnostics-panel" aria-label="连接诊断">
      <header className="panel-header">
        <div>
          <span className="panel-icon">
            <Activity size={18} />
          </span>
          <div>
            <h2>连接诊断</h2>
            <p>使用已保存的服务配置检查网络和通知</p>
          </div>
        </div>
      </header>
      <div className="records-toolbar">
        <button
          type="button"
          className="button button-secondary"
          disabled={checking}
          onClick={() => void checkConnections()}
        >
          {checking ? (
            <>
              <RefreshCw size={15} className="spin" />
              正在检查…
            </>
          ) : (
            '检查 IPv4 来源与 Zone'
          )}
        </button>
        <button
          type="button"
          className="button button-secondary"
          disabled={sending}
          onClick={() => void testWebhook()}
        >
          {sending ? (
            <>
              <RefreshCw size={15} className="spin" />
              正在发送…
            </>
          ) : (
            '发送 Webhook 测试通知'
          )}
        </button>
      </div>
      {delivery && (
        <p className="sync-history-message" role="status">
          {delivery}
        </p>
      )}
      {connectionError && (
        <p className="sync-history-message" role="alert">
          {connectionError}
        </p>
      )}
      {connections && (
        <div className="sync-history-message" role="status">
          <p>
            Cloudflare Zone DNS 读取
            {connections.zone_access
              ? '成功'
              : connections.zone_configured
                ? '失败，请检查 Token 权限与网络'
                : '尚未配置'}
          </p>
          <ul>
            {connections.sources.map((source, index) => (
              <li key={index}>
                {index === 0 ? '首选来源' : '备用来源 ' + index} · {source.host} ·{' '}
                {source.ipv4 ?? source.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
