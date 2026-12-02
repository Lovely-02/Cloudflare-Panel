import { useReducedMotion } from 'framer-motion';

export function AmbientBackground() {
  const reducedMotion = useReducedMotion();
  return <div className={`ambient ${reducedMotion ? 'reduced' : ''}`} aria-hidden="true"><div className="ambient-grid" /><div className="ambient-glow" /></div>;
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'brand-compact' : ''}`}><span className="brand-symbol" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M11 27.5a7.5 7.5 0 0 1-.7-15A10 10 0 0 1 29.4 11a8.3 8.3 0 0 1 .4 16.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/><path d="m13 23 5-5 4 4 6-7M23 15h5v5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg></span>{!compact && <span className="brand-copy"><strong>Cloudflare</strong><small>PANEL</small></span>}</div>;
}
