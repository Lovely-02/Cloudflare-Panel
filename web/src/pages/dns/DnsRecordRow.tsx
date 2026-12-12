import { memo } from 'react';
import { Cloud } from 'lucide-react';
import { ResourceDetails } from '../ResourceDetails';
import { displayType, typeTone } from './records';
import type { CloudRecord } from './records';

interface RowProps {
  record: CloudRecord;
  details: boolean;
  selected: boolean;
  managed: boolean;
  canWrite: boolean;
  onToggle: (id: string) => void;
  onEdit: (record: CloudRecord) => void;
}

export const DnsRecordRow = memo(function DnsRecordRow({
  record,
  details,
  selected,
  managed,
  canWrite,
  onToggle,
  onEdit,
}: RowProps) {
  const type = displayType(record);
  return (
    <tr>
      <td className="cloud-select">
        <input
          type="checkbox"
          aria-label={`选择 ${record.name}`}
          checked={selected}
          disabled={!canWrite}
          onChange={() => onToggle(record.id)}
        />
      </td>
      <td className="cloud-name">
        <strong>{record.name}</strong>
        {managed && <small className="cloud-managed">DDNS 同步</small>}
      </td>
      <td className="cloud-type">
        <span className={`dns-type-badge tone-${typeTone(type)}`}>{type}</span>
      </td>
      <td className="cloud-content">
        {record.priority == null ? '' : `${record.priority} `}
        {record.content ?? (record.data ? JSON.stringify(record.data) : '—')}
      </td>
      <td className="cloud-proxy">
        <span className={`proxy-badge ${record.proxied ? 'is-proxied' : 'is-dns'}`}>
          <Cloud size={13} />
          {record.proxied ? '已代理' : '仅 DNS'}
        </span>
      </td>
      <td className="cloud-ttl">{record.ttl === 1 ? '自动' : `${record.ttl} 秒`}</td>
      {details && (
        <>
          <td className="cloud-tags" data-empty={!record.tags?.length}>
            {record.tags?.join(', ') || '—'}
          </td>
          <td className="cloud-comment" data-empty={!record.comment}>
            {record.comment || '—'}
          </td>
          <td className="cloud-record-details">
            <ResourceDetails label="查看">
              {() => (
                <dl>
                  <dt>记录 ID</dt>
                  <dd>{record.id}</dd>
                  <dt>创建时间</dt>
                  <dd>{record.created_on ? new Date(record.created_on).toLocaleString() : '—'}</dd>
                  <dt>更新时间</dt>
                  <dd>{record.modified_on ? new Date(record.modified_on).toLocaleString() : '—'}</dd>
                </dl>
              )}
            </ResourceDetails>
          </td>
        </>
      )}
      <td className="cloud-actions-cell">
        <button className="button button-secondary" disabled={!canWrite} onClick={() => onEdit(record)}>
          编辑
        </button>
      </td>
    </tr>
  );
});
