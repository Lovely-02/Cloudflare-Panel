import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, Moon, ShieldCheck, Sun, Zap } from 'lucide-react';
import { Brand, TrafficLights } from '../components/Ambient';
import { NetworkOrb } from '../components/NetworkOrb';
import type { Theme } from '../types';

interface LoginProps {
  busy: boolean;
  error: string;
  theme: Theme;
  onTheme: () => void;
  onLogin: (token: string) => void;
}

export function Login({ busy, error, theme, onTheme, onLogin }: LoginProps) {
  const [token, setToken] = useState('');
  const [visible, setVisible] = useState(false);
  return (
    <main className="login-screen">

      <section className="login-window">
        <header className="window-titlebar login-titlebar"><TrafficLights /><span>云团控制台</span><button className="icon-button" type="button" onClick={onTheme} aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button></header>
        <div className="login-layout">
          <motion.section className="login-visual" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>
            <Brand />
            <div className="login-visual-copy"><span className="eyebrow"><i /> NEXT-GEN NETWORK</span><h1>连接无界。<br /><em>始终在线。</em></h1><p>让动态 IP 与云端 DNS 精准同步，<br />你的数字世界，从此触手可及。</p></div>
            <NetworkOrb active={busy} />
            <div className="login-features"><span><Zap size={14} /> 实时监测</span><span><ShieldCheck size={14} /> 加密存储</span><span><Check size={14} /> 自动同步</span></div>
          </motion.section>
          <motion.section className="login-form-panel" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.7, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}>
            <div className="login-form-inner">
              <div className="login-lock"><LockKeyhole size={24} /></div>
              <span className="eyebrow">SECURE ACCESS</span>
              <h2>欢迎回来</h2><p>输入管理员密钥，进入网络控制中心。</p>
              <form onSubmit={event => { event.preventDefault(); onLogin(token.trim()); }}>
                <label htmlFor="admin-token">管理员密钥</label>
                <div className={`secret-input ${error ? 'has-error' : ''}`}><KeyRound size={18} /><input id="admin-token" type={visible ? 'text' : 'password'} value={token} onChange={event => setToken(event.target.value)} required autoComplete="current-password" autoFocus placeholder="输入你的管理员密钥" /><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? '隐藏密钥' : '显示密钥'}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
                <div className="login-form-meta"><span><ShieldCheck size={13} /> 本地加密验证</span>{error && <motion.span role="alert" className="field-error" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}>{error}</motion.span>}</div>
                <motion.button whileTap={{ scale: 0.98 }} className="button button-primary login-submit" type="submit" disabled={busy || !token.trim()}>{busy ? <><LoaderCircle className="spin" size={18} /> 正在建立安全连接</> : <>进入控制中心 <ArrowRight size={18} /></>}</motion.button>
              </form>
              <div className="login-help"><span>密钥仅在当前会话中使用</span><span className="secure-badge"><i /> TLS READY</span></div>
            </div>
          </motion.section>
        </div>
      </section>
      <footer className="login-footer"><span>DDNS-RS · NETWORK INFRASTRUCTURE</span><span>v0.0.3</span></footer>
    </main>
  );
}



