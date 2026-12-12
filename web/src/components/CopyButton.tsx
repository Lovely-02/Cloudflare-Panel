import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Notify } from '../types';

export function CopyButton({ value, label, notify }: { value: string; label?: string; notify: Notify }) {
  const [copied, setCopied] = useState(false);
  const title = '复制' + (label ?? ' ' + value);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      notify('success', (label || '域名') + '已复制', value);
    } catch {
      notify('error', '复制失败', '请手动选择并复制内容。');
    }
  }

  return (
    <button className="icon-button copy-button" type="button" onClick={copy} aria-label={title} title={title}>
      {copied ? <Check size={16} /> : <Copy size={15} />}
    </button>
  );
}
