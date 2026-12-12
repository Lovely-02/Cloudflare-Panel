import { useState, type ReactNode } from 'react';

// Large zones can have thousands of rows. Format dates and verification data only on expansion.
export function ResourceDetails({ label, children }: { label: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && children()}
    </details>
  );
}
