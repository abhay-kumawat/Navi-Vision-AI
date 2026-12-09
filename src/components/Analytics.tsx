import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Loader2, Timer, Layers, Target, X } from 'lucide-react';
import type { SessionRecord } from '../types';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';

interface Stats {
  total: number;
  avgLatency: number | null;
  ocrCount: number;
  detectionCount: number;
  classCounts: [string, number][];
  latencies: number[];
}

export default function Analytics({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<SessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setError('Sign in with an account to view saved analytics across sessions.');
      setLoading(false);
      return;
    }
    if (user.provider === 'clerk' || user.provider === 'local') {
      try {
        const saved = localStorage.getItem(`navivision_history_${user.id}`);
        const parsed = saved ? (JSON.parse(saved) as unknown) : [];
        setRows(Array.isArray(parsed) ? (parsed as SessionRecord[]) : []);
      } catch {
        setRows([]);
      }
      setLoading(false);
      return;
    }
    if (!supabase) {
      setError('Cloud analytics storage is not configured.');
      setLoading(false);
      return;
    }
    supabase
      .from('assistant_sessions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500)
      .then(({ data, error: err }) => {
        if (err) setError('Could not load analytics data.');
        else setRows((data ?? []) as SessionRecord[]);
        setLoading(false);
      });
  }, [user]);

  const stats: Stats = useMemo(() => {
    const latencies = rows.filter((r) => r.latency_ms != null).map((r) => r.latency_ms!);
    const counts = new Map<string, number>();
    let detectionCount = 0;
    for (const r of rows) {
      for (const o of r.objects ?? []) {
        counts.set(o.class, (counts.get(o.class) ?? 0) + 1);
        detectionCount++;
      }
    }
    return {
      total: rows.length,
      avgLatency: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
      ocrCount: rows.filter((r) => r.kind === 'text').length,
      detectionCount,
      classCounts: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
      latencies,
    };
  }, [rows]);

  const maxCount = stats.classCounts[0]?.[1] ?? 1;
  const p50 = percentile(stats.latencies, 50);
  const p95 = percentile(stats.latencies, 95);

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/95 overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-2">
              <BarChart3 className="w-6 h-6 text-teal-400" /> Analytics
            </h2>
            <p className="text-slate-400 text-sm mt-1">Detection statistics and performance across your recent sessions.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800" aria-label="Close analytics">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
          </div>
        ) : error ? (
          <p className="text-rose-300 text-sm">{error}</p>
        ) : (
          <div className="space-y-6">
            {/* Metric cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard icon={Layers} label="Responses" value={String(stats.total)} />
              <MetricCard icon={Target} label="Detections logged" value={String(stats.detectionCount)} />
              <MetricCard icon={BarChart3} label="OCR reads" value={String(stats.ocrCount)} />
              <MetricCard
                icon={Timer}
                label="Avg latency"
                value={stats.avgLatency != null ? `${stats.avgLatency} ms` : '—'}
              />
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              {/* Latency distribution */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-4">
                  Processing Latency (per detection pass)
                </h3>
                <div className="grid grid-cols-3 gap-4 text-center">
                  <LatencyStat label="Median (p50)" value={p50} />
                  <LatencyStat label="p95" value={p95} />
                  <LatencyStat label="Samples" value={stats.latencies.length} />
                </div>
                {stats.latencies.length === 0 && (
                  <p className="text-sm text-slate-500 mt-4">Use the assistant with the camera on to collect latency samples.</p>
                )}
                <p className="text-xs text-slate-500 mt-4 leading-relaxed">
                  Latency is the time one detection pass takes on your device. Values under ~500 ms feel responsive; the 900 ms loop keeps the interface smooth on modest hardware.
                </p>
              </div>

              {/* Top detected classes */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-4">Most Detected Objects</h3>
                {stats.classCounts.length === 0 ? (
                  <p className="text-sm text-slate-500">No detections recorded yet.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {stats.classCounts.map(([cls, count]) => (
                      <li key={cls} className="flex items-center gap-3">
                        <span className="w-24 text-sm capitalize truncate">{cls}</span>
                        <div className="flex-1 h-2.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-400 transition-all duration-500"
                            style={{ width: `${(count / maxCount) * 100}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs text-slate-400 w-8 text-right">{count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function MetricCard({ icon: Icon, label, value }: { icon: typeof Layers; label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <Icon className="w-5 h-5 text-teal-400 mb-2" />
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-xs text-slate-400">{label}</p>
    </div>
  );
}

function LatencyStat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-xl bg-slate-950/60 border border-slate-800 py-3">
      <p className="text-xl font-bold font-mono text-teal-300">{value != null ? `${value}` : '—'}<span className="text-sm text-slate-400">{value != null ? ' ms' : ''}</span></p>
      <p className="text-[11px] text-slate-500">{label}</p>
    </div>
  );
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const s = [...sorted].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return s[idx];
}
