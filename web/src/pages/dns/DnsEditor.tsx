import { useState } from 'react';
import type { FormEvent } from 'react';
import { Modal } from '../../components/UI';
import { tunnel } from './records';
import type { CloudRecord } from './records';

const recordTypes =
  'A AAAA CAA CERT CNAME DNSKEY DS HTTPS LOC MX NAPTR NS OPENPGPKEY PTR SMIMEA SRV SSHFP SVCB TLSA TXT URI'.split(
    ' ',
  );
const structuredFields: Record<string, string[]> = {
  CAA: ['flags', 'tag', 'value'],
  CERT: ['type', 'key_tag', 'algorithm', 'certificate'],
  DNSKEY: ['flags', 'protocol', 'algorithm', 'public_key'],
  DS: ['key_tag', 'algorithm', 'digest_type', 'digest'],
  HTTPS: ['priority', 'target', 'value'],
  LOC: [
    'lat_degrees',
    'lat_minutes',
    'lat_seconds',
    'lat_direction',
    'long_degrees',
    'long_minutes',
    'long_seconds',
    'long_direction',
    'altitude',
    'size',
    'precision_horz',
    'precision_vert',
  ],
  NAPTR: ['order', 'preference', 'flags', 'service', 'regex', 'replacement'],
  SMIMEA: ['usage', 'selector', 'matching_type', 'certificate'],
  SRV: ['priority', 'weight', 'port', 'target'],
  SSHFP: ['algorithm', 'type', 'fingerprint'],
  SVCB: ['priority', 'target', 'value'],
  TLSA: ['usage', 'selector', 'matching_type', 'certificate'],
  URI: ['weight', 'target'],
};

export function DnsEditor({
  record,
  managed,
  busy,
  canSave,
  error,
  onSave,
  onClose,
}: {
  record: CloudRecord | null;
  managed: boolean;
  busy: boolean;
  canSave: boolean;
  error: string;
  onSave: (payload: object) => void;
  onClose: () => void;
}) {
  const [type, setType] = useState(record?.type ?? 'A');
  const [proxied, setProxied] = useState(!!record?.proxied);
  const [ttl, setTtl] = useState(record?.ttl ?? 1);
  const [validation, setValidation] = useState('');
  const canProxy =
    type === record?.type && record.proxiable != null
      ? record.proxiable
      : ['A', 'AAAA', 'CNAME'].includes(type);
  const fields = structuredFields[type];
  const data = type === record?.type ? record?.data : undefined;
  const useStructuredData = !!data || (!!fields && (type !== record?.type || !record.content));
  const hasPriority = type === 'MX' || type === 'URI';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    setValidation('');
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '');
    const payload: Record<string, unknown> = {
      type,
      name: value('name').trim(),
      ttl: canProxy && proxied ? 1 : ttl,
      comment: value('comment'),
      tags: value('tags')
        .split(/\r?\n/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
    if (payload.ttl !== 1 && ttl < 30) {
      setValidation('TTL 请输入 1（自动）或 30 至 86400 秒，具体下限取决于 Cloudflare 套餐。');
      return;
    }
    if (canProxy) payload.proxied = proxied;
    if (useStructuredData) {
      try {
        const parsed = JSON.parse(value('data'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        payload.data = parsed;
      } catch {
        setValidation('记录数据必须是有效的 JSON 对象。');
        return;
      }
    } else {
      payload.content = value('content');
    }
    if (hasPriority) payload.priority = Number(value('priority'));
    if (record && type === record.type) {
      const original: Record<string, unknown> = {
        ...record,
        proxied: !!record.proxied,
        comment: record.comment ?? '',
        tags: record.tags ?? [],
      };
      for (const [key, value] of Object.entries(payload)) {
        if (JSON.stringify(value) === JSON.stringify(original[key])) delete payload[key];
      }
      if (!Object.keys(payload).length) {
        onClose();
        return;
      }
    }
    onSave(payload);
  };

  return (
    <Modal
      open
      title={record ? '编辑 DNS 记录' : '添加 DNS 记录'}
      description="修改仅作用于当前 Cloudflare Zone，保存后立即提交。"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <button type="button" className="button button-secondary" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            form="dns-record-editor"
            className="button button-primary"
            disabled={!canSave}
          >
            {busy ? '正在保存…' : '保存记录'}
          </button>
        </>
      }
    >
      <form id="dns-record-editor" className="dns-editor-fields" onSubmit={submit}>
        {managed && (
          <p>DDNS 会在下次同步时更新此域名的 IPv4 地址。改名或改类型后，服务可能会重新创建原来的 A 记录。</p>
        )}
        {record && tunnel(record) && (
          <p>隧道记录使用 CNAME 目标。隧道连接和源站配置由 Cloudflare Tunnel 管理。</p>
        )}
        <label>
          记录类型
          <select
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setProxied(false);
            }}
          >
            {[...new Set([...recordTypes, ...(record ? [record.type] : [])])].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          名称
          <input name="name" autoFocus required defaultValue={record?.name} placeholder="@ 或子域名" />
        </label>
        {useStructuredData ? (
          <label>
            记录数据 (JSON)
            <textarea
              name="data"
              key={type}
              rows={6}
              required
              defaultValue={data ? JSON.stringify(data, null, 2) : ''}
            />
            {fields && <small>字段：{fields.join(', ')}</small>}
          </label>
        ) : (
          <label>
            内容
            <textarea
              name="content"
              rows={2}
              key={type}
              required
              defaultValue={type === record?.type ? record.content : ''}
            />
          </label>
        )}
        {hasPriority && (
          <label>
            优先级
            <input
              name="priority"
              type="number"
              min={0}
              max={65535}
              required
              defaultValue={record?.priority ?? 10}
            />
          </label>
        )}
        {canProxy && (
          <label className="proxy-toggle">
            <input type="checkbox" checked={proxied} onChange={(event) => setProxied(event.target.checked)} />
            启用 Cloudflare 代理
          </label>
        )}
        <label>
          TTL（秒，1 为自动）
          <input
            type="number"
            min={1}
            max={86400}
            required
            disabled={canProxy && proxied}
            value={canProxy && proxied ? 1 : ttl}
            onChange={(event) => setTtl(Number(event.target.value))}
          />
        </label>
        <label>
          注释
          <input name="comment" defaultValue={record?.comment} />
        </label>
        <label>
          标签（每行一个）
          <textarea name="tags" rows={2} defaultValue={record?.tags?.join('\n')} placeholder="owner:team" />
        </label>
        {(validation || error) && <p role="alert">{validation || error}</p>}
      </form>
    </Modal>
  );
}
