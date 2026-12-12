import { useState, type MouseEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export function usePagination<T>(rows: T[], size: number) {
  const [index, setIndex] = useState(0);
  const pages = Math.ceil(rows.length / size);
  const page = Math.max(0, Math.min(index, pages - 1));
  const start = page * size;
  return {
    items: rows.slice(start, start + size),
    reset: () => setIndex(0),
    pagination: { page, pages, setIndex },
  };
}

interface PageProps {
  page: number;
  pages: number;
  setIndex: (index: number) => void;
  label: string;
}

export function Pagination({ page, pages, setIndex, label }: PageProps) {
  if (pages < 2) return null;
  function go(event: MouseEvent<HTMLButtonElement>, index: number) {
    const panel = event.currentTarget.closest('.panel');
    setIndex(index);
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView();
  }
  return (
    <nav className="pagination" aria-label={label + '分页'}>
      <button
        className="icon-button"
        disabled={!page}
        onClick={(event) => go(event, page - 1)}
        aria-label="上一页"
      >
        <ChevronLeft size={16} />
      </button>
      <span aria-live="polite">
        {page + 1} / {pages}
      </span>
      <button
        className="icon-button"
        disabled={page + 1 === pages}
        onClick={(event) => go(event, page + 1)}
        aria-label="下一页"
      >
        <ChevronRight size={16} />
      </button>
    </nav>
  );
}
