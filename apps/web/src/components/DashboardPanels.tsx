import React from 'react';
import { Link } from 'react-router-dom';

function formatDmy(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export const Last30DaysPanel: React.FC<{
  data: {
    peakOpen: number;
    days: Array<{ date: string; openCount: number; closedCount: number }>;
  };
}> = ({ data }) => {
  const days = data?.days ?? [];
  const peak = Math.max(1, data?.peakOpen ?? 0);
  const maxClosed = Math.max(1, ...days.map((d) => d.closedCount));

  const w = 500;
  const h = 110;
  const pts = days
    .map((d, i) => {
      const x = days.length > 1 ? (i / (days.length - 1)) * w : w;
      const y = h - (d.openCount / peak) * (h - 14) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const areaPts = `0,${h} ${pts} ${w},${h}`;

  const firstDate = days[0]?.date ? formatDmy(days[0].date) : '';
  const lastDate = days[days.length - 1]?.date
    ? formatDmy(days[days.length - 1].date)
    : '';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">Last 30 days</h3>
        <span className="text-xs text-slate-500">
          Open tasks, peak {data?.peakOpen ?? 0}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-28 w-full overflow-visible rounded bg-slate-50/50"
        preserveAspectRatio="none"
      >
        <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="#e2e8f0" strokeWidth="1" />
        <polygon points={areaPts} fill="#e2e8f0" opacity="0.6" />
        <polyline
          points={pts}
          fill="none"
          stroke="#1d153d"
          strokeWidth="2"
        />
      </svg>

      {/* Closed per day amber bars */}
      <div className="mt-2 flex h-7 items-end gap-1 border-t border-slate-100 pt-1">
        {days.map((d) => {
          const barH = d.closedCount > 0 ? Math.max(18, (d.closedCount / maxClosed) * 100) : 0;
          return (
            <div
              key={d.date}
              title={`${formatDmy(d.date)}: ${d.closedCount} closed`}
              className="flex-1 flex items-end h-full"
            >
              {barH > 0 && (
                <div
                  className="w-full rounded-t bg-[#ffbf01]"
                  style={{ height: `${barH}%` }}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
        <span>{firstDate}</span>
        <span>Closed per day</span>
        <span>{lastDate}</span>
      </div>
    </div>
  );
};

export const StatusDistributionPanel: React.FC<{
  dist: {
    OPEN: number;
    WORK_IN_PROGRESS: number;
    IN_REVIEW: number;
    DONE: number;
    total: number;
  };
}> = ({ dist }) => {
  const total = Math.max(1, dist?.total ?? 0);
  const rows = [
    { key: 'OPEN', label: 'Open', count: dist?.OPEN ?? 0, color: 'bg-slate-400' },
    {
      key: 'WORK_IN_PROGRESS',
      label: 'Work in Progress',
      count: dist?.WORK_IN_PROGRESS ?? 0,
      color: 'bg-blue-600',
    },
    {
      key: 'IN_REVIEW',
      label: 'In Review',
      count: dist?.IN_REVIEW ?? 0,
      color: 'bg-[#ffbf01]',
    },
    { key: 'DONE', label: 'Done', count: dist?.DONE ?? 0, color: 'bg-emerald-600' },
  ];

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">Status distribution</h3>
        <span className="text-xs text-slate-500">{dist?.total ?? 0} task(s)</span>
      </div>

      <div className="mb-4 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
        {rows.map((r) =>
          r.count > 0 ? (
            <div
              key={r.key}
              className={r.color}
              style={{ width: `${(r.count / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>

      <div className="space-y-2.5 text-sm">
        {rows.map((r) => {
          const pct = dist?.total ? ((r.count / dist.total) * 100).toFixed(1) : '0.0';
          return (
            <div key={r.key} className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-700">
                <span className={`h-2.5 w-2.5 rounded-sm ${r.color}`} />
                <span>{r.label}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-bold text-slate-900">{r.count}</span>
                <span className="w-12 text-right text-xs text-slate-400">
                  {pct}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const WorkloadPanel: React.FC<{
  workload: Array<{ person: string; total: number; late: number }>;
}> = ({ workload }) => {
  const maxTotal = Math.max(1, ...workload.map((w) => w.total));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">Workload</h3>
        <span className="text-xs text-slate-500">Open tasks per person</span>
      </div>

      {workload.length === 0 ? (
        <p className="text-sm text-slate-500">No open tasks assigned.</p>
      ) : (
        <div className="space-y-3 text-sm">
          {workload.map((w) => {
            const latePct = (w.late / maxTotal) * 100;
            const onTimePct = ((w.total - w.late) / maxTotal) * 100;
            return (
              <div key={w.person} className="flex items-center gap-3">
                <div className="w-32 truncate text-slate-700" title={w.person}>
                  {w.person}
                </div>
                <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  {latePct > 0 && (
                    <div
                      className="bg-rose-600"
                      style={{ width: `${latePct}%` }}
                    />
                  )}
                  {onTimePct > 0 && (
                    <div
                      className="bg-[#1d153d]"
                      style={{ width: `${onTimePct}%` }}
                    />
                  )}
                </div>
                <div className="flex w-20 items-center justify-end gap-1.5 text-xs">
                  <span className="font-bold text-slate-900">{w.total}</span>
                  {w.late > 0 && (
                    <span className="font-medium text-rose-600">
                      {w.late} late
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const NeedsAttentionPanel: React.FC<{
  attention: Array<{
    id: number;
    code: string;
    title: string;
    projectId: number;
    projectName: string;
    status: string;
    priority: number;
    dueDate: string;
    daysOverdue: number;
    assignee: string;
  }>;
  onSelectTask?: (id: number) => void;
}> = ({ attention, onSelectTask }) => {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">Needs attention</h3>
        <span className="text-xs text-slate-500">Worst first</span>
      </div>

      {attention.length === 0 ? (
        <p className="text-sm text-slate-500">No overdue tasks.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {attention.map((t) => {
            const inner = (
              <div className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900">
                    {t.title}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {t.projectName} · {t.status.replace(/_/g, ' ')} · {t.assignee} ·{' '}
                    {t.dueDate ? formatDmy(t.dueDate) : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                    {t.daysOverdue} day(s) overdue
                  </span>
                  {t.priority > 0 && (
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      P{t.priority}
                    </span>
                  )}
                </div>
              </div>
            );

            return onSelectTask ? (
              <button
                key={t.id}
                onClick={() => onSelectTask(t.id)}
                className="block w-full text-left hover:bg-slate-50"
              >
                {inner}
              </button>
            ) : (
              <Link
                key={t.id}
                to={`/projects/${t.projectId}?task=${t.id}`}
                className="block hover:bg-slate-50"
              >
                {inner}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
};
