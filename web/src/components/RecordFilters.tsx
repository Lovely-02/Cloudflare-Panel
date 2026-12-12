import { Search, X } from 'lucide-react';

interface Props<T extends string> {
  search: string;
  onSearch: (value: string) => void;
  label: string;
  options: Record<T, string>;
  filter: T;
  onFilter: (value: T) => void;
  counts?: Record<T, number>;
}

export function RecordFilters<T extends string>({
  label,
  search,
  onSearch,
  options,
  filter,
  onFilter,
  counts,
}: Props<T>) {
  return (
    <div className="records-toolbar">
      <div className="search-field">
        <Search size={16} />
        <input
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={label + '…'}
          aria-label={label}
        />
        {search && (
          <button onClick={() => onSearch('')} aria-label="清空搜索">
            <X size={15} />
          </button>
        )}
      </div>
      <div className="record-filters" role="group" aria-label={counts ? '按域名状态筛选' : '按同步结果筛选'}>
        {(Object.keys(options) as T[]).map((key) => (
          <button key={key} aria-pressed={key === filter} onClick={() => onFilter(key)}>
            {options[key]}
            {counts && <span>{counts[key]}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
