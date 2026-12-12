import { useState, type FormEvent } from 'react';
import { ArrowRight, CircleHelp, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Brand, ThemeButton } from './Brand';
import { SecretInput } from './SecretInput';
import { Landscape } from './Landscape';
import type { Theme } from '../types';

interface LoginProps {
  busy: boolean;
  restoring: boolean;
  error: string;
  theme: Theme;
  onTheme: () => void;
  onLogin: (token: string) => void;
  onInitialize?: (token: string) => Promise<string>;
  onRetry?: () => Promise<void>;
}

export function Login({
  busy,
  restoring,
  error,
  theme,
  onTheme,
  onLogin,
  onInitialize,
  onRetry,
}: LoginProps) {
  const [token, setToken] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [help, setHelp] = useState(false);
  const feedback = message || error;
  const initialize = !!onInitialize;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!token.trim()) {
      setMessage('请输入管理员密钥。');
      return;
    }
    if (!onInitialize) return onLogin(token.trim());
    if (!/^[!-~]{16,128}$/u.test(token) || token !== confirmation) {
      setMessage('请输入 16–128 个无空格的 ASCII 字符，并确保两次输入一致。');
      return;
    }
    try {
      await onInitialize(token);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '密钥保存失败，请稍后重试。');
    }
  }

  return (
    <main className="login-screen">
      <Landscape />
      <header className="login-topbar">
        <Brand />
        <ThemeButton theme={theme} onTheme={onTheme} />
      </header>
      <section className="login-card">
        <div className="login-icon">
          <LockKeyhole size={24} strokeWidth={1.8} />
        </div>
        {restoring ? (
          <>
            <h1>恢复管理员会话</h1>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : (
              <p role="status">正在验证已保存的会话…</p>
            )}
            {onRetry && (
              <button className="button button-secondary" type="button" onClick={onRetry}>
                重试
              </button>
            )}
          </>
        ) : (
          <>
            <h1>{initialize ? '设置新管理员密钥' : '登录控制台'}</h1>
            <p>{initialize ? '首次登录需要更换初始化密钥。' : '管理 DDNS、DNS 记录和 Cloudflare 隧道'}</p>
            <form onSubmit={submit}>
              <div className="field">
                <div className="login-label">
                  <label htmlFor="admin-token">{initialize ? '新管理员密钥' : '管理员密钥'}</label>
                  {!initialize && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setHelp(!help)}
                      aria-expanded={help}
                      aria-controls={help ? 'login-help' : undefined}
                    >
                      <CircleHelp size={14} />
                      如何获取
                    </button>
                  )}
                </div>
                {help && (
                  <p className="login-hint" id="login-help">
                    首次启动时，请在服务终端或容器日志中查看初始化密钥。更换过密钥后，请使用你保存的新密钥。
                  </p>
                )}
                <SecretInput
                  id="admin-token"
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setMessage('');
                  }}
                  required
                  disabled={busy}
                  autoComplete={initialize ? 'new-password' : 'current-password'}
                  minLength={initialize ? 16 : undefined}
                  maxLength={initialize ? 128 : undefined}
                  placeholder={initialize ? '16–128 个无空格 ASCII 字符' : '请输入管理员密钥'}
                  aria-invalid={!!feedback}
                  aria-describedby={feedback ? 'login-error' : help ? 'login-help' : undefined}
                />
              </div>
              {initialize && (
                <div className="field">
                  <label htmlFor="confirm-admin-token">确认新密钥</label>
                  <SecretInput
                    id="confirm-admin-token"
                    label="确认密钥"
                    value={confirmation}
                    maxLength={128}
                    required
                    disabled={busy}
                    placeholder="再次输入新密钥"
                    onChange={(event) => {
                      setConfirmation(event.target.value);
                      setMessage('');
                    }}
                  />
                </div>
              )}
              {feedback && (
                <p className="field-error" id="login-error" role="alert">
                  {feedback}
                </p>
              )}
              <button className="button button-primary login-submit" type="submit" disabled={busy}>
                {busy ? (
                  <>
                    <LoaderCircle className="spin" size={18} />
                    {initialize ? '正在保存…' : '正在验证…'}
                  </>
                ) : (
                  <>
                    {initialize ? '保存并进入控制台' : '进入控制台'}
                    <ArrowRight size={18} />
                  </>
                )}
              </button>
            </form>
            <footer>
              <ShieldCheck size={16} />
              请仅在受信任的设备上登录
            </footer>
          </>
        )}
      </section>
    </main>
  );
}
