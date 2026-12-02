import { motion, useReducedMotion } from 'framer-motion';

export function AmbientBackground() {
  const reducedMotion = useReducedMotion();
  return (
    <div className="ambient" aria-hidden="true">
      <div className="ambient-grid" />
      <motion.div className="aurora aurora-one" animate={reducedMotion ? undefined : { x: [0, 90, -20, 0], y: [0, -45, 30, 0], scale: [1, 1.12, 0.96, 1] }} transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut' }} />
      <motion.div className="aurora aurora-two" animate={reducedMotion ? undefined : { x: [0, -80, 30, 0], y: [0, 60, -30, 0], scale: [1, 0.9, 1.15, 1] }} transition={{ duration: 28, repeat: Infinity, ease: 'easeInOut' }} />
      <div className="noise" />
    </div>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <span className="brand-symbol" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none"><path d="M11 27.5a7.5 7.5 0 0 1-.7-15A10 10 0 0 1 29.4 11a8.3 8.3 0 0 1 .4 16.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/><path d="m13 23 5-5 4 4 6-7M23 15h5v5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </span>
      {!compact && <span className="brand-copy"><strong>云团</strong><small>DDNS CONTROL</small></span>}
    </div>
  );
}

export function TrafficLights() {
  return <div className="traffic-lights" aria-hidden="true"><i /><i /><i /></div>;
}
