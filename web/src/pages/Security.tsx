import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, CheckCircle2, Clipboard, Copy, Eye, EyeOff, Fingerprint, KeyRound, LoaderCircle, LockKeyhole, RefreshCw, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import type { ToastTone } from '../types';
import { Modal, PageHeading } from '../components/UI';

interface SecurityProps {
  persistent: boolean;
  rotating: boolean;
  onRotate: (custom: string | null) => Promise<string>;
  notify: (tone: ToastTone, title: string, description?: string) => void;
}

export function Security({ persistent, rotating, onRotate, notify }: SecurityProps) {
  const [custom, setCustom] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visible, setVisible] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'random' | 'custom' | null>(null);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [tokenVisible, setTokenVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const valid = /^[!-~]{16,128}$/u.test(custom) && custom === confirmation;
  const requestRotate = (action: 'random' | 'custom') => {
    setError('');
    if (action === 'custom' && !valid) { setError('请输入 16–128 个无空格的 ASCII 字符，并确保两次输入一致。'); return; }
    setConfirmAction(action);
  };
  const rotate = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    try { const token = await onRotate(action === 'custom' ? custom : null); if (action === 'random') { setGeneratedToken(token); setTokenVisible(false); } else { setCustom(''); setConfirmation(''); notify('success', '管理员密钥已更新', '新密钥已生效，旧密钥已失效。'); } }
    catch (reason) { setError(reason instanceof Error ? reason.message : '密钥更换失败，请稍后重试。'); }
  };
  const copyToken = async () => { if (!generatedToken) return; try { await navigator.clipboard.writeText(generatedToken); setCopied(true); notify('success', '新密钥已复制', '请将其保存到安全的密码管理器。'); window.setTimeout(() => setCopied(false), 1800); } catch { setError('自动复制失败，请选中文本后手动复制。'); } };
  return <motion.main className="page security-page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
    <PageHeading eyebrow="SECURITY & ACCESS" title="安全中心" description="管理管理员访问凭据，守护你的网络控制平面。" />
    <section className="security-hero glass-panel"><div className="security-hero-glow" /><motion.div className="security-emblem" whileHover={{ rotate: -5, scale: 1.04 }}><span /><ShieldCheck size={42} strokeWidth={1.4} /><i /></motion.div><div><span className="eyebrow">PROTECTION ACTIVE</span><h2>你的控制台受到安全保护</h2><p>管理员凭据经过哈希验证，Cloudflare Token 采用本地密钥加密存储。</p></div><span className="security-status"><i /> 安全运行中</span></section>
    <div className="security-grid">
      <section className="glass-panel credential-panel"><header className="panel-header"><div><span className="panel-icon"><KeyRound size={18} /></span><div><h2>管理员密钥</h2><p>更换后，旧密钥将立即失效</p></div></div><span className="security-level"><ShieldCheck size={13} /> 高安全级</span></header>
        <AnimatePresence mode="wait">{generatedToken ? <motion.div className="generated-token" key="generated" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}><div className="generated-success"><motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', delay: 0.1 }}><Check size={27} /></motion.span><div><h3>新密钥已生成</h3><p>这是新密钥唯一一次完整显示，请立即保存。</p></div></div><label htmlFor="generated-token">新管理员密钥</label><div className="generated-token-input"><input id="generated-token" type={tokenVisible ? 'text' : 'password'} value={generatedToken} readOnly onFocus={event => event.target.select()} /><button className="icon-button" onClick={() => setTokenVisible(value => !value)} aria-label={tokenVisible ? '隐藏新密钥' : '显示新密钥'}>{tokenVisible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div><div className="generated-actions"><button className="button button-primary" onClick={copyToken}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? '已复制' : '复制新密钥'}</button><button className="button button-secondary" onClick={() => setGeneratedToken(null)}>我已安全保存</button></div><p className="token-warning"><ShieldAlert size={14} /> 关闭此视图后，将无法再次查看完整密钥。</p></motion.div> : <motion.form key="form" className="credential-form" onSubmit={event => { event.preventDefault(); requestRotate('custom'); }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="field"><label htmlFor="custom-token">自定义新密钥</label><div className="input-with-icon"><LockKeyhole size={17} /><input id="custom-token" type={visible ? 'text' : 'password'} value={custom} onChange={event => { setCustom(event.target.value); setError(''); }} minLength={16} maxLength={128} required disabled={rotating} autoComplete="new-password" placeholder="16–128 个无空格 ASCII 字符" /><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? '隐藏密钥' : '显示密钥'}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div><PasswordStrength value={custom} /></div>
          <div className="field"><label htmlFor="confirm-token">确认新密钥</label><div className={`input-with-icon ${confirmation && custom !== confirmation ? 'has-error' : ''}`}><Fingerprint size={17} /><input id="confirm-token" type={visible ? 'text' : 'password'} value={confirmation} onChange={event => { setConfirmation(event.target.value); setError(''); }} maxLength={128} required disabled={rotating} autoComplete="new-password" placeholder="再次输入新密钥" />{confirmation && custom === confirmation && <CheckCircle2 size={17} className="input-success" />}</div>{confirmation && custom !== confirmation && <small className="field-error">两次输入的密钥不一致</small>}</div>
          {error && <motion.p className="form-message form-error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}><ShieldAlert size={16} />{error}</motion.p>}
          <div className="credential-actions"><button type="submit" className="button button-secondary" disabled={rotating || !custom || !confirmation}>{rotating ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={16} />}保存自定义密钥</button><button type="button" className="button button-primary" onClick={() => requestRotate('random')} disabled={rotating}>{rotating ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={16} />}随机生成安全密钥</button></div>
        </motion.form>}</AnimatePresence>
      </section>
      <aside className="security-side">
        <section className="glass-panel security-tips"><header><ShieldCheck size={18} /><h3>安全建议</h3></header><ul><li><span><Check size={13} /></span><div><strong>使用高强度唯一密钥</strong><p>避免与其他服务复用相同凭据。</p></div></li><li><span><Check size={13} /></span><div><strong>妥善保存新密钥</strong><p>建议使用可信的密码管理器。</p></div></li><li><span><Check size={13} /></span><div><strong>定期轮换访问凭据</strong><p>怀疑泄露时请立即更换密钥。</p></div></li></ul></section>
        <section className="glass-panel session-card"><header><Fingerprint size={18} /><h3>当前会话</h3></header><div><span>访问身份</span><strong>Administrator</strong></div><div><span>认证状态</span><strong className="text-success"><i /> 已验证</strong></div><div><span>会话存储</span><strong>{persistent ? '浏览器持久化' : '仅当前页面会话'}</strong></div><footer><LockKeyhole size={13} /> {persistent ? '登录后 30 天内可重新打开免登录' : '关闭页面后需重新验证'}</footer></section>
      </aside>
    </div>
    <Modal open={confirmAction !== null} onClose={() => { if (!rotating) setConfirmAction(null); }} title="更换管理员密钥？" eyebrow="SECURITY CONFIRMATION" className="confirm-modal" footer={<><button className="button button-ghost" onClick={() => setConfirmAction(null)} disabled={rotating}>取消</button><button className="button button-danger" onClick={rotate} disabled={rotating}>{rotating ? <LoaderCircle className="spin" size={17} /> : <RefreshCw size={16} />}确认更换</button></>}><div className="confirm-warning"><span><ShieldAlert size={26} /></span><div><strong>此操作会立即使旧密钥失效</strong><p>其他使用当前密钥的页面或客户端都需要重新登录。新密钥生效后，当前会话将自动完成切换。</p></div></div><div className="confirm-detail"><Clipboard size={16} /><span>{confirmAction === 'random' ? '系统将生成一个高强度随机密钥。' : '将使用你输入的自定义密钥。'}</span></div></Modal>
  </motion.main>;
}

function PasswordStrength({ value }: { value: string }) {
  const length = Math.min(value.length, 32);
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter(pattern => pattern.test(value)).length;
  const score = value.length < 16 ? 0 : Math.min(4, Math.floor(length / 8) + variety - 1);
  const labels = ['至少 16 个字符', '强度较弱', '强度一般', '强度良好', '强度极高'];
  return <div className="password-strength"><div>{[1, 2, 3, 4].map(level => <motion.i key={level} className={level <= score ? `filled strength-${score}` : ''} animate={{ scaleX: level <= score ? 1 : 0.96 }} />)}</div><span>{labels[score]}</span></div>;
}
