import { useCallback, useEffect, useState } from 'react';
import { Bookmark, Clock, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { VisualMomentItem } from '../types';

export default function MomentsView() {
  const [moments, setMoments] = useState<VisualMomentItem[]>([]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/moments');
      if (!res.ok) return;
      const data = (await res.json()) as { moments: VisualMomentItem[] };
      setMoments(data.moments ?? []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim()) return;
    try {
      const res = await apiFetch('/api/moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), summary: summary.trim(), tags: [] }),
      });
      if (res.ok) {
        const created = (await res.json()) as VisualMomentItem;
        setMoments((prev) => [created, ...prev]);
        setTitle('');
        setSummary('');
      }
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await apiFetch(`/api/moments/${id}`, { method: 'DELETE' });
      if (res.ok) setMoments((prev) => prev.filter((m) => m.id !== id));
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#111622] px-5 py-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-400">
          Saved Observations &amp; Notes
        </p>
        <h3 className="text-xl font-bold text-white mt-0.5">My Visual Moments</h3>
        <p className="text-xs sm:text-sm text-slate-400">
          User-approved visual summaries and accessibility notes saved for quick recall.
        </p>
      </div>

      <form onSubmit={handleSave} className="rounded-2xl border border-white/10 bg-[#111622] p-4 grid sm:grid-cols-[220px_1fr_auto] gap-2.5">
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Moment title (e.g. Gate 2 schedule)"
          className="px-3 py-2.5 rounded-xl bg-[#0b0e14] border border-white/10 text-sm"
        />
        <input
          required
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Visual note or extracted description..."
          className="px-3 py-2.5 rounded-xl bg-[#0b0e14] border border-white/10 text-sm"
        />
        <button
          type="submit"
          className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Save
        </button>
      </form>

      {moments.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#111622] p-8 text-center text-sm text-slate-500">
          No saved visual moments yet.
        </div>
      ) : (
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {moments.map((m) => (
            <li key={m.id} className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Bookmark className="w-4 h-4 text-orange-400 shrink-0" />
                  <h4 className="font-semibold text-sm text-white truncate">{m.title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(m.id)}
                  className="text-slate-400 hover:text-rose-400 p-1"
                  aria-label={`Delete ${m.title}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {m.snapshot_b64 && (
                <img src={m.snapshot_b64} alt={m.title} className="w-full h-32 object-cover rounded-xl border border-white/10" />
              )}
              <p className="text-xs text-slate-300 leading-relaxed">{m.summary}</p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3" /> {new Date(m.created_at).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
