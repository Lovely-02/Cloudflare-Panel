import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, Moon, ShieldCheck, Sun } from 'lucide-react';
import { Brand } from '../components/Ambient';
import type { Theme } from '../types';

interface LoginProps { busy: boolean; restoring: boolean; error: string; theme: Theme; onTheme: () => void; onLogin: (token: string) => void; onInitialize?: (token: string) => Promise<string>; onRetry?: () => Promise<void> }

export function Login({ busy, restoring, error, theme, onTheme, onLogin, onInitialize, onRetry }: LoginProps) {
  const [token, setToken] = useState('');
  const [visible, setVisible] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [initializeError, setInitializeError] = useState('');
  const initialize = async () => {
    if (!onInitialize) return;
    if (!/^[!-~]{16,128}$/u.test(token) || token !== confirmation) {
      setInitializeError('请输入 16–128 个无空格的 ASCII 字符，并确保两次输入一致。');
      return;
    }
    setInitializeError('');
    try {
      await onInitialize(token);
    } catch (reason) {
      setInitializeError(reason instanceof Error ? reason.message : '密钥保存失败，请稍后重试。');
    }
  };
  return <main className="login-screen">
    <section className="login-shell">
      <div className="login-topbar"><Brand /><button className="button button-quiet" type="button" onClick={onTheme} aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}{theme === 'dark' ? '浅色模式' : '深色模式'}</button></div>
      <div className="login-layout">
        <motion.section className="login-visual" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
          <span className="eyebrow">PRIVATE NETWORK CONTROL</span>
          <h1>你的网络，<br />始终指向正确位置。</h1>
          <p>在一个安静、可靠的控制台中管理动态 DNS、Cloudflare 解析与隧道。</p>
          <div className="login-benefits"><span><Check size={15} />自动检测公网 IP 变化</span><span><Check size={15} />集中管理 DNS 与 Tunnel</span><span><Check size={15} />敏感凭据本地加密存储</span></div>
          <div className="login-network-art" aria-hidden="true"><span className="network-node node-a" /><span className="network-node node-b" /><span className="network-node node-c" /><i className="network-line line-a" /><i className="network-line line-b" /><GlobeMark /></div>
        </motion.section>
        <motion.section className="login-form-panel" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}>
          <div className="login-form-inner">
            <div className="login-lock"><LockKeyhole size={22} /></div>
            {onInitialize ? <>
              <h2>设置新管理员密钥</h2><p>首次登录后，必须更换初始化密钥才能进入控制台。</p>
              <form onSubmit={event => { event.preventDefault(); void initialize(); }}>
                <div className="field"><label htmlFor="new-admin-token">新管理员密钥</label><div className="secret-input"><KeyRound size={18} /><input id="new-admin-token" type="password" value={token} onChange={event => { setToken(event.target.value); setInitializeError(''); }} autoComplete="new-password" minLength={16} maxLength={128} required disabled={busy} autoFocus /></div><small>16–128 个无空格 ASCII 字符</small></div>
                <div className="field"><label htmlFor="confirm-admin-token">确认新密钥</label><div className="secret-input"><KeyRound size={18} /><input id="confirm-admin-token" type="password" value={confirmation} onChange={event => { setConfirmation(event.target.value); setInitializeError(''); }} autoComplete="new-password" maxLength={128} required disabled={busy} /></div></div>
                {(initializeError || error) && <p className="field-error" role="alert">{initializeError || error}</p>}
                <button className="button button-primary login-submit" type="submit" disabled={busy}>{busy ? '正在保存…' : '保存并进入控制台'}</button>
              </form>
            </> : restoring ? <>
              <h2>恢复管理员会话</h2>
              {error ? <p className="field-error" role="alert">{error}</p> : <p role="status">正在验证已保存的会话…</p>}
              {onRetry && <button className="button button-secondary login-submit" type="button" onClick={() => void onRetry()}>重试</button>}
            </> : <>
            <span className="eyebrow">管理员验证</span><h2>登录控制台</h2><p>输入此实例的管理员密钥以继续。</p>
            <form onSubmit={event => { event.preventDefault(); if (token.trim()) onLogin(token.trim()); }}>
              <div className={`field ${error ? 'field-invalid' : ''}`}><label htmlFor="admin-token">管理员密钥</label><div className="secret-input"><KeyRound size={18} /><input id="admin-token" type={visible ? 'text' : 'password'} value={token} onChange={event => setToken(event.target.value)} required disabled={busy} autoComplete="current-password" autoFocus placeholder="输入管理员密钥" aria-invalid={!!error} aria-describedby={error ? 'login-error' : 'login-hint'} /><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? '隐藏密钥' : '显示密钥'}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>{error ? <small className="field-error" id="login-error" role="alert">{error}</small> : <small id="login-hint">密钥仅用于本次会话，不会保存在浏览器中。</small>}</div>
              <button className="button button-primary login-submit" type="submit" disabled={busy || !token.trim()}>{busy ? <><LoaderCircle className="spin" size={18} />正在验证…</> : <>进入控制台<ArrowRight size={18} /></>}</button>
            </form>
            <div className="login-help"><ShieldCheck size={15} /><span>请仅在你信任的设备和网络中登录</span></div>
            </>}
          </div>
        </motion.section>
      </div>
    </section>
    <footer className="login-footer"><span>Cloudflare Panel</span><span>自托管 · 私有 · 可控</span></footer>
  </main>;
}
function GlobeMark() {
  return <svg viewBox="0 0 160 160" fill="none"><circle cx="80" cy="80" r="45" /><ellipse cx="80" cy="80" rx="20" ry="45" /><path d="M35 80h90M45 55h70M45 105h70" /></svg>;
}
