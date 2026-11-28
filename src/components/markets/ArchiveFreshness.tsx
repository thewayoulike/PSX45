import React, { useEffect, useState } from 'react';
import { fetchArchiveStatus, type ArchiveDataset } from '../../services/pypsxArchive';

const day = (s: string) => /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(s.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : s;
const when = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + ' PKT' : s;
};

/** "Exchange archive data up to …" so people know how fresh the history-based panels are. */
export function ArchiveFreshness() {
  const [rows, setRows] = useState<ArchiveDataset[] | null>(null);
  useEffect(() => { fetchArchiveStatus().then(setRows); }, []);
  const dated = (rows || []).filter(r => r.to);
  if (!dated.length) return null;
  const latest = dated.reduce((a, b) => (b.to > a.to ? b : a));
  const refreshed = dated.map(r => r.refreshed).filter(Boolean).sort().at(-1);
  return (
    <p className="mk-small" title={dated.map(r => `${r.name}: up to ${day(r.to)}`).join('\n')}>
      Exchange archive data runs up to <strong>{day(latest.to)}</strong>{refreshed ? `, last refreshed ${when(refreshed)}` : ''}. Hover for each dataset. Past-data panels below (block trades, short selling, margin, index history) are only as fresh as this.
    </p>
  );
}
