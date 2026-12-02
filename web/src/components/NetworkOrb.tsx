import { motion, useReducedMotion } from 'framer-motion';
import { Cloud, Radio } from 'lucide-react';

export function NetworkOrb({ ip, active = false, compact = false }: { ip?: string | null; active?: boolean; compact?: boolean }) {
  const reducedMotion = useReducedMotion();
  const animate = !reducedMotion;
  return (
    <div className={`network-orb ${active ? 'is-active' : ''} ${compact ? 'orb-compact' : ''}`} aria-hidden="true">
      <div className="orb-glow" />
      <motion.svg className="orb-rings" viewBox="0 0 420 420" fill="none" animate={animate ? { rotate: 360 } : undefined} transition={{ duration: 70, repeat: Infinity, ease: 'linear' }}>
        <circle cx="210" cy="210" r="174" stroke="currentColor" strokeOpacity=".16" strokeDasharray="2 8" />
        <circle cx="210" cy="210" r="139" stroke="currentColor" strokeOpacity=".22" strokeDasharray="44 10 3 10" />
        <ellipse cx="210" cy="210" rx="172" ry="76" stroke="url(#orbGradient)" strokeOpacity=".55" transform="rotate(-24 210 210)" />
        <ellipse cx="210" cy="210" rx="157" ry="60" stroke="currentColor" strokeOpacity=".16" transform="rotate(55 210 210)" />
        <path d="M74 128c62 46 201 66 282 22M55 262c93-42 222-38 311 19" stroke="currentColor" strokeOpacity=".11" />
        <defs><linearGradient id="orbGradient" x1="60" y1="100" x2="365" y2="320"><stop stopColor="#7c6cff"/><stop offset=".5" stopColor="#45dbea"/><stop offset="1" stopColor="#7c6cff" stopOpacity="0"/></linearGradient></defs>
      </motion.svg>
      <motion.div className="orb-spinner" animate={animate ? { rotate: -360 } : undefined} transition={{ duration: active ? 7 : 20, repeat: Infinity, ease: 'linear' }}>
        <span className="satellite satellite-one"><i /></span><span className="satellite satellite-two"><Radio size={13} /></span>
      </motion.div>
      <div className="orb-grid-sphere"><span /><span /><span /></div>
      <motion.div className="orb-core" animate={animate && active ? { scale: [1, 1.06, 1], boxShadow: ['0 0 50px rgba(108,92,255,.35)', '0 0 85px rgba(64,222,235,.55)', '0 0 50px rgba(108,92,255,.35)'] } : undefined} transition={{ duration: 2.2, repeat: Infinity }}>
        <Cloud size={compact ? 30 : 42} strokeWidth={1.35} />
        <span>CLOUDFLARE</span>
      </motion.div>
      {ip && <motion.div key={ip} className="orb-ip" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}><i />{ip}</motion.div>}
      <div className="orb-coordinate coordinate-one">DNS / A</div><div className="orb-coordinate coordinate-two">IPV4 · LIVE</div>
    </div>
  );
}
