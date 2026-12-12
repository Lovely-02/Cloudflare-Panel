import {
  BellRing,
  ChevronRight,
  Clock3,
  Cloud,
  Globe2,
  Network,
  Send,
  Server,
  TriangleAlert,
} from 'lucide-react';
import { FormField } from '../../components/UI';
import { intervalLabel } from '../../lib/utils';
import { CloudFields } from './CloudFields';
import { formatAddress, type FieldErrors, type SettingsForm } from './form';

interface SectionProps {
  form: SettingsForm;
  errors: FieldErrors;
  update: <K extends keyof SettingsForm>(name: K, value: SettingsForm[K]) => void;
  onSetup?: () => void;
}

export function DdnsSection({ form, errors, update, onSetup }: SectionProps) {
  return (
    <>
      <section className="settings-column">
        <header>
          <h2>
            <Cloud size={17} />
            Cloudflare
          </h2>
          {onSetup && (
            <button className="text-button" type="button" onClick={onSetup}>
              配置向导
              <ChevronRight size={15} />
            </button>
          )}
        </header>
        <CloudFields
          prefix="settings"
          domains={form.domains}
          onDomains={(value) => update('domains', value)}
          domainError={errors.domains}
          token={form.cloudflare_token}
          onToken={(value) => update('cloudflare_token', value)}
          hasToken={form.has_cloudflare_token}
          clearToken={form.clear_cloudflare_token}
        />
        {form.has_cloudflare_token && (
          <label className="settings-remove">
            <input
              type="checkbox"
              checked={form.clear_cloudflare_token}
              onChange={(event) => update('clear_cloudflare_token', event.target.checked)}
            />
            移除 Token 并停止 DNS 自动更新
          </label>
        )}
        <FormField
          label="Zone ID"
          htmlFor="settings-zone-id"
          hint="留空时根据同步域名自动识别。"
          error={errors.zone_id}
        >
          <input
            id="settings-zone-id"
            aria-describedby="settings-zone-id-hint"
            value={form.zone_id}
            placeholder="自动识别"
            onChange={(event) => update('zone_id', event.target.value)}
            spellCheck={false}
            maxLength={32}
            aria-invalid={!!errors.zone_id}
          />
        </FormField>
      </section>
      <section className="settings-column">
        <h2>
          <Clock3 size={17} />
          自动检测
        </h2>
        <FormField
          label="同步间隔（秒）"
          htmlFor="settings-interval"
          required
          hint="允许 60–86400 秒，建议每 5–15 分钟检测一次。"
          error={errors.interval_seconds}
        >
          <input
            id="settings-interval"
            aria-describedby="settings-interval-hint"
            type="number"
            min={60}
            max={86400}
            required
            value={form.interval_seconds}
            onChange={(event) => update('interval_seconds', event.target.value)}
            aria-invalid={!!errors.interval_seconds}
          />
        </FormField>
        <div className="interval-options" role="group" aria-label="快捷设置同步间隔">
          {[300, 900, 3600, 21600].map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={form.interval_seconds === String(value)}
              onClick={() => update('interval_seconds', String(value))}
            >
              {intervalLabel(value)}
            </button>
          ))}
        </div>
        <FormField
          label="备用公网 IP 来源"
          htmlFor="settings-ip-urls"
          error={errors.ip_urls}
          hint="首选来源失败后按顺序尝试。每行一个 HTTPS 地址，最多 12 个。"
        >
          <textarea
            id="settings-ip-urls"
            aria-describedby="settings-ip-urls-hint"
            rows={5}
            spellCheck={false}
            value={form.ip_urls}
            onChange={(event) => update('ip_urls', event.target.value)}
            placeholder="https://example.com/ip"
            aria-invalid={!!errors.ip_urls}
          />
        </FormField>
      </section>
    </>
  );
}

export function NetworkSection({ form, errors, update }: SectionProps) {
  return (
    <>
      <section className="settings-column">
        <h2>
          <Server size={17} />
          服务监听
        </h2>
        <FormField
          label="监听地址"
          htmlFor="settings-host"
          hint="127.0.0.1 仅允许本机访问，0.0.0.0 监听所有网卡。"
          error={errors.host}
          required
        >
          <input
            id="settings-host"
            aria-describedby="settings-host-hint"
            value={form.host}
            required
            spellCheck={false}
            onChange={(event) => update('host', event.target.value)}
            aria-invalid={!!errors.host}
          />
        </FormField>
        <FormField
          label="监听端口"
          htmlFor="settings-port"
          hint="允许范围 1–65535"
          error={errors.port}
          required
        >
          <input
            id="settings-port"
            aria-describedby="settings-port-hint"
            type="number"
            min={1}
            max={65535}
            required
            value={form.port}
            onChange={(event) => update('port', event.target.value)}
            aria-invalid={!!errors.port}
          />
        </FormField>
        <p className="settings-note">
          <Globe2 size={16} />
          保存后监听 <code>{formatAddress(form.host, form.port)}</code>
        </p>
      </section>
      <section className="settings-column">
        <h2>
          <Network size={17} />
          反向代理
        </h2>
        <FormField
          label="受信代理"
          htmlFor="settings-proxies"
          hint="每行一个 IP 或 CIDR。监听非回环地址时必须指定受信代理。"
        >
          <textarea
            id="settings-proxies"
            aria-describedby="settings-proxies-hint"
            rows={5}
            value={form.trusted_proxies}
            placeholder={'127.0.0.1\n10.0.0.0/8'}
            spellCheck={false}
            onChange={(event) => update('trusted_proxies', event.target.value)}
          />
        </FormField>
        <p className="settings-note settings-caution">
          <TriangleAlert size={16} />
          修改监听地址、端口或受信代理可能导致面板断开。请先确认新的访问方式。
        </p>
      </section>
    </>
  );
}

export function NotificationsSection({ form, errors, update }: SectionProps) {
  return (
    <>
      <section className="settings-column">
        <h2>
          <Send size={17} />
          接收地址
        </h2>
        <FormField
          label="Webhook 地址"
          htmlFor="settings-webhook-url"
          error={errors.webhook_url}
          hint={
            form.has_webhook_url
              ? '已配置。留空以保留原地址，填写新地址以替换。'
              : '填写支持 JSON 请求的 HTTPS 地址。留空时关闭通知。'
          }
        >
          <input
            id="settings-webhook-url"
            aria-describedby="settings-webhook-url-hint"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={form.webhook_url}
            onChange={(event) => update('webhook_url', event.target.value)}
            disabled={form.clear_webhook_url}
            placeholder="https://example.com/webhook"
            aria-invalid={!!errors.webhook_url}
          />
        </FormField>
        {form.has_webhook_url && (
          <label className="settings-remove">
            <input
              type="checkbox"
              checked={form.clear_webhook_url}
              onChange={(event) => update('clear_webhook_url', event.target.checked)}
            />
            移除 Webhook 地址并关闭通知
          </label>
        )}
      </section>
      <section className="settings-column">
        <h2>
          <BellRing size={17} />
          告警规则
        </h2>
        <FormField
          label="连续失败阈值（次）"
          htmlFor="settings-webhook-failure-threshold"
          required
          hint="连续失败达到阈值时发送告警，全部恢复后再通知一次。"
          error={errors.webhook_failure_threshold}
        >
          <input
            id="settings-webhook-failure-threshold"
            aria-describedby="settings-webhook-failure-threshold-hint"
            type="number"
            min={1}
            max={4294967295}
            required
            value={form.webhook_failure_threshold}
            onChange={(event) => update('webhook_failure_threshold', event.target.value)}
            aria-invalid={!!errors.webhook_failure_threshold}
          />
        </FormField>
      </section>
    </>
  );
}
