import type { DnsRecord } from '../types';

export interface Run {
  checked_at: number;
  manual: boolean;
  ipv4: string | null;
  error: string | null;
  records: DnsRecord[];
}

export type ResultFilter = 'all' | 'success' | 'failed';

export function filterHistory(runs: Run[], domain: string, filter: ResultFilter) {
  const query = domain.trim().toLowerCase();
  return runs.flatMap((run) => {
    const records = query
      ? run.records.filter((record) => record.name.toLowerCase().includes(query))
      : run.records;
    if (query && !records.length) return [];
    const failed = !!run.error || records.some((record) => !!record.error);
    if (filter !== 'all' && (filter === 'failed') !== failed) return [];
    return [{ run, records, failed }];
  });
}
