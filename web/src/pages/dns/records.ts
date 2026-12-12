export interface CloudRecord {
  id: string;
  type: string;
  name: string;
  content?: string;
  data?: Record<string, unknown>;
  priority?: number;
  ttl: number;
  proxied?: boolean;
  proxiable?: boolean;
  comment?: string;
  tags?: string[];
  modified_on?: string;
  created_on?: string;
}

export const tunnel = (record: CloudRecord) =>
  record.type === 'CNAME' && /\.cfargotunnel\.com\.?$/i.test(record.content ?? '');
export const displayType = (record: CloudRecord) => (tunnel(record) ? '隧道' : record.type);
export const typeTone = (type: string) => {
  if (type === 'A' || type === 'AAAA') return 'blue';
  if (type === 'CNAME' || type === '隧道') return 'orange';
  if (type === 'TXT' || type === 'SPF') return 'purple';
  if (type === 'MX' || type === 'SRV') return 'teal';
  return 'neutral';
};

export function matchesSearch(record: CloudRecord, query: string) {
  if (!query) return true;
  if (
    record.name.toLowerCase().includes(query) ||
    record.content?.toLowerCase().includes(query) ||
    record.comment?.toLowerCase().includes(query) ||
    record.tags?.some((tag) => tag.toLowerCase().includes(query))
  )
    return true;
  return !!record.data && JSON.stringify(record.data).toLowerCase().includes(query);
}
