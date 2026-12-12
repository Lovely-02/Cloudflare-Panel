import '../styles/settings.css';
import { useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, LoaderCircle, Monitor, RefreshCw, ShieldCheck } from 'lucide-react';
import { SecretInput } from '../components/SecretInput';
import { FormField, FormMessage, Modal, PageHeading, StatusPill } from '../components/UI';
import type { Notify } from '../types';

interface SecurityProps {
  persistent: boolean;
  rotating: boolean;
  onRotate: (custom: string | null) => Promise<string>;
  notify: Notify;
}

export function Security({ persistent, rotating, onRotate, notify }: SecurityProps) {
  const [custom, setCustom] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [action, setAction] = useState<'random' | 'custom' | null>(null);
  const [generated, setGenerated] = useState('');
  const [error, setError] = useState('');
  const mismatch = !!confirmation && custom !== confirmation;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^[!-~]{16,128}$/u.test(custom)) {
      setError('请输入 16–128 个无空格的 ASCII 字符。');
      return;
    }
    if (!mismatch && confirmation) setAction('custom');
  };

  const rotate = async () => {
    if (!action || rotating) return;
    setError('');
    try {
      const token = await onRotate(action === 'custom' ? custom : null);
      setCustom('');
      setConfirmation('');
      if (action === 'random') setGenerated(token);
      else notify('success', '管理员密钥已更新', '新密钥已生效，旧密钥已失效。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '密钥更换失败，请稍后重试。');
    } finally {
      setAction(null);
    }
  };

  return (
    <main className="page security-page">
      <PageHeading title="安全" description="更换管理员密钥，查看当前浏览器的登录状态。" />
      <div className="security-grid">
        <section className="panel credential-panel">
          <header className="panel-header">
            <div>
              <span className="panel-icon">
                <KeyRound size={18} />
              </span>
              <h2>管理员密钥</h2>
            </div>
          </header>
          {generated ? (
            <GeneratedKey token={generated} notify={notify} onSaved={() => setGenerated('')} />
          ) : (
            <form className="credential-form" onSubmit={submit} noValidate>
              <FormField label="自定义新密钥" htmlFor="custom-token" required>
                <SecretInput
                  id="custom-token"
                  value={custom}
                  onChange={(event) => {
                    setCustom(event.target.value);
                    setError('');
                  }}
                  minLength={16}
                  maxLength={128}
                  required
                  disabled={rotating}
                  placeholder="16–128 个无空格 ASCII 字符"
                />
                <PasswordStrength value={custom} />
              </FormField>
              <FormField
                label="确认新密钥"
                htmlFor="confirm-token"
                required
                error={mismatch ? '两次输入的密钥不一致' : undefined}
              >
                <SecretInput
                  id="confirm-token"
                  label="确认密钥"
                  value={confirmation}
                  onChange={(event) => {
                    setConfirmation(event.target.value);
                    setError('');
                  }}
                  maxLength={128}
                  required
                  disabled={rotating}
                  placeholder="再次输入新密钥"
                  aria-invalid={mismatch}
                  aria-describedby={mismatch ? 'confirm-token-hint' : undefined}
                />
              </FormField>
              {error && <FormMessage>{error}</FormMessage>}
              <div className="credential-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setAction('random')}
                  disabled={rotating}
                >
                  <RefreshCw size={16} />
                  随机生成密钥
                </button>
                <button
                  type="submit"
                  className="button button-primary"
                  disabled={rotating || !custom || !confirmation || mismatch}
                >
                  <KeyRound size={16} />
                  保存自定义密钥
                </button>
              </div>
            </form>
          )}
        </section>
        <SessionDetails persistent={persistent} />
      </div>
      <Modal
        open={action !== null}
        onClose={() => {
          if (!rotating) setAction(null);
        }}
        title="更换管理员密钥？"
        description={
          action === 'random' ? '系统将生成随机密钥，生成后请立即保存。' : '将使用你刚刚输入的新密钥。'
        }
        footer={
          <>
            <button className="button button-secondary" onClick={() => setAction(null)} disabled={rotating}>
              取消
            </button>
            <button className="button button-danger" onClick={rotate} disabled={rotating}>
              {rotating && <LoaderCircle className="spin" size={17} />}
              {rotating ? '正在更换…' : '确认更换'}
            </button>
          </>
        }
      >
        <p>旧密钥将立即失效，其他设备需要重新登录。当前浏览器会自动切换到新会话。</p>
      </Modal>
    </main>
  );
}

function GeneratedKey({ token, notify, onSaved }: { token: string; notify: Notify; onSaved: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      notify('success', '新密钥已复制', '请将其保存到密码管理器。');
    } catch {
      setCopied(false);
      notify('error', '自动复制失败', '请显示密钥并选中文本后手动复制。');
    }
  };
  return (
    <div className="credential-form">
      <FormMessage tone="success">新密钥已生效。离开此页后将无法再次查看，请立即保存。</FormMessage>
      <FormField label="新管理员密钥" htmlFor="generated-token">
        <SecretInput
          id="generated-token"
          label="新密钥"
          value={token}
          readOnly
          onFocus={(event) => event.target.select()}
        />
      </FormField>
      <div className="credential-actions">
        <button className="button button-secondary" onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? '已复制' : '复制新密钥'}
        </button>
        <button className="button button-primary" onClick={onSaved}>
          我已安全保存
        </button>
      </div>
    </div>
  );
}

function SessionDetails({ persistent }: { persistent: boolean }) {
  return (
    <aside className="panel session-card">
      <header className="panel-header">
        <div>
          <span className="panel-icon">
            <Monitor size={18} />
          </span>
          <h2>当前会话</h2>
        </div>
        <StatusPill tone="healthy" label="已验证" />
      </header>
      <dl>
        <div>
          <dt>访问身份</dt>
          <dd>管理员</dd>
        </div>
        <div>
          <dt>会话存储</dt>
          <dd>{persistent ? '当前浏览器' : '仅当前标签页'}</dd>
        </div>
        <div>
          <dt>登录有效期</dt>
          <dd>{persistent ? '登录后 30 天' : '关闭标签页后需重新登录'}</dd>
        </div>
      </dl>
      <p className="settings-note">
        <ShieldCheck size={16} />
        请为面板设置独立密钥并妥善保存。怀疑密钥泄露时请立即更换。
      </p>
    </aside>
  );
}

function PasswordStrength({ value }: { value: string }) {
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((pattern) => pattern.test(value)).length;
  const score = value.length < 16 ? 0 : Math.min(4, Math.floor(value.length / 8) + variety - 1);
  const labels = ['至少 16 个字符', '强度较弱', '强度一般', '强度良好', '强度较高'];
  return (
    <div className="password-strength" data-score={score}>
      {[1, 2, 3, 4].map((level) => (
        <i key={level} className={level <= score ? 'filled' : ''} />
      ))}
      <span>{labels[score]}</span>
    </div>
  );
}
