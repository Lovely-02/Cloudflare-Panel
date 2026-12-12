import { RefreshCw } from 'lucide-react';

export function SyncButton({
  syncing,
  disabled,
  onClick,
}: {
  syncing: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="button button-primary" disabled={disabled || syncing} onClick={onClick}>
      <RefreshCw className={syncing ? 'spin' : ''} size={16} />
      {syncing ? '正在同步…' : '立即同步'}
    </button>
  );
}
