import '../../styles/settings.css';
import { useState, type FormEvent } from 'react';
import { Cloud, LoaderCircle, ShieldCheck } from 'lucide-react';
import { FormMessage, Modal } from '../../components/UI';
import { configureCloudflare } from '../../lib/api';
import type { DdnsStatus } from '../../types';
import { CloudFields } from './CloudFields';
import { domainError, splitLines } from './form';

interface SetupProps {
  open: boolean;
  onClose: () => void;
  adminToken: string;
  status: DdnsStatus;
  onSaved: () => void;
  onUnauthorized: () => void;
}

const setupErrors: Record<number, string> = {
  400: '请检查域名和 Cloudflare Token 的格式。',
  409: '当前配置已变更，本次输入未保存。请关闭向导并刷新服务设置。',
  422: '无法访问目标 Cloudflare Zone，请检查域名和 Token 权限。',
  504: '查询 Cloudflare 超时，请稍后重试。',
};

export function CloudflareSetup({ open, ...props }: SetupProps) {
  return open ? <SetupDialog {...props} /> : null;
}

function SetupDialog({ onClose, adminToken, status, onSaved, onUnauthorized }: Omit<SetupProps, 'open'>) {
  const [domains, setDomains] = useState(() => status.records.map((record) => record.name).join('\n'));
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const list = splitLines(domains);
    const issue = list.length ? domainError(list) : '请至少填写一个完整域名。';
    if (issue || !token.trim()) {
      setError(issue || '请输入 Cloudflare API Token。');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const response = await configureCloudflare(adminToken, list, token.trim());
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) {
        setError(setupErrors[response.status] ?? '无法保存 Token，请检查服务日志和配置目录权限。');
        return;
      }
      onSaved();
      onClose();
    } catch {
      setError('连接失败，输入已保留，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title="连接 Cloudflare"
      description="验证通过后，服务会自动识别 Zone 并开始首次同步。"
      footer={
        <>
          <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            form="cloudflare-setup-form"
            className="button button-primary"
            disabled={busy || !domains.trim() || !token.trim()}
          >
            {busy ? <LoaderCircle className="spin" size={17} /> : <Cloud size={17} />}
            {busy ? '正在验证…' : '保存并开始同步'}
          </button>
        </>
      }
    >
      <form id="cloudflare-setup-form" onSubmit={submit} noValidate>
        <fieldset className="settings-fields" disabled={busy}>
          <CloudFields
            prefix="setup"
            domains={domains}
            onDomains={(value) => {
              setDomains(value);
              setError('');
            }}
            token={token}
            onToken={(value) => {
              setToken(value);
              setError('');
            }}
          />
          {error && <FormMessage>{error}</FormMessage>}
          <p className="settings-note">
            <ShieldCheck size={16} />
            Token 在本地加密保存，面板不会回显已保存的内容。
          </p>
        </fieldset>
      </form>
    </Modal>
  );
}
