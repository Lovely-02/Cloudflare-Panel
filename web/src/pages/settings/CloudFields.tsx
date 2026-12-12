import { SecretInput } from '../../components/SecretInput';
import { FormField } from '../../components/UI';
import { splitLines } from './form';

interface CloudFieldsProps {
  prefix: 'settings' | 'setup';
  domains: string;
  onDomains: (value: string) => void;
  domainError?: string;
  token: string;
  onToken: (value: string) => void;
  hasToken?: boolean;
  clearToken?: boolean;
}

export function CloudFields({
  prefix,
  domains,
  onDomains,
  domainError,
  token,
  onToken,
  hasToken,
  clearToken,
}: CloudFieldsProps) {
  const required = prefix === 'setup';
  const domainsId = `${prefix}-domains`;
  const tokenId = `${prefix}-token`;
  return (
    <>
      <FormField
        label="同步域名"
        htmlFor={domainsId}
        required={required}
        error={domainError}
        hint={`${splitLines(domains).length} / 20 个域名，须在同一 Zone 下，每行一个`}
      >
        <textarea
          id={domainsId}
          aria-describedby={domainsId + '-hint'}
          rows={4}
          required={required}
          value={domains}
          onChange={(event) => onDomains(event.target.value)}
          placeholder={'home.example.com\nnas.example.com'}
          spellCheck={false}
          aria-invalid={!!domainError}
        />
      </FormField>
      <FormField
        label="Cloudflare API Token"
        htmlFor={tokenId}
        required={required}
        hint={
          hasToken
            ? '已保存。留空以保留现有 Token。'
            : '需要 Zone 读取和 DNS 编辑权限。管理隧道还需 Tunnel 编辑权限。'
        }
      >
        <SecretInput
          id={tokenId}
          aria-describedby={tokenId + '-hint'}
          label=" Token"
          required={required}
          value={token}
          onChange={(event) => onToken(event.target.value)}
          maxLength={256}
          placeholder={hasToken ? '输入新 Token 以替换' : '输入 API Token'}
          disabled={clearToken}
        />
      </FormField>
    </>
  );
}
