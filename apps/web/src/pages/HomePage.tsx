import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutGrid,
  ChevronRight,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  Last30DaysPanel,
  NeedsAttentionPanel,
  StatusDistributionPanel,
  WorkloadPanel,
} from '../components/DashboardPanels';

const STATUS_PILL: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700',
  WORK_IN_PROGRESS: 'bg-blue-100 text-blue-800',
  IN_REVIEW: 'bg-amber-100 text-amber-800',
  DONE: 'bg-emerald-100 text-emerald-800',
};

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

export const HomePage: React.FC = () => {
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['home-dashboard', selectedProjectId],
    queryFn: () =>
      apiFetch<any>(
        `/dashboard/home${selectedProjectId ? `?projectId=${selectedProjectId}` : ''}`,
      ),
  });

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading dashboard...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700">
        <p>Unable to load dashboard analytics right now.</p>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-3 rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
        >
          Retry
        </button>
      </div>
    );
  }

  const selectedProj = (data.allProjects ?? []).find(
    (p: any) => String(p.id) === selectedProjectId,
  );

  return (
    <div className="space-y-5">
      {/* Organization Portfolio View Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#1d153d]">
            <LayoutGrid className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {selectedProj
                ? `${selectedProj.name} (${selectedProj.code})`
                : 'Organization Portfolio View'}
            </h2>
            <p className="text-xs text-slate-500">
              {selectedProj
                ? 'Showing filtered analytics for selected project'
                : 'Showing aggregated portfolio analytics across whole organization'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-[#1d153d]">View by Project:</span>
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800"
          >
            <option value="">★ All Projects (Whole Portfolio)</option>
            {(data.allProjects ?? []).map((p: any) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-indigo-500 via-emerald-500 via-amber-400 to-rose-500" />
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Active Projects
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {data.kpis.activeProjects}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">You have access to</div>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Open Tasks
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {data.kpis.open}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">Across all projects</div>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-rose-500 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Overdue Tasks
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {data.kpis.overdue}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">Needs a decision</div>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-2 border-t-amber-400 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Due This Week
          </div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {data.kpis.dueThisWeek ?? 0}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">Next 7 days</div>
        </div>
      </div>

      {/* Projects at a glance (Most at risk first) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            Projects at a glance
          </h2>
          <span className="text-xs text-slate-500">Most at risk first</span>
        </div>

        {data.projectsAtAGlance.length === 0 ? (
          <p className="text-sm text-slate-500">No active projects yet.</p>
        ) : (
          <div className="space-y-3">
            {data.projectsAtAGlance.map((p: any) => (
              <Link
                key={p.id}
                to={`/projects/${p.id}`}
                className="flex flex-wrap items-center gap-4 rounded-lg px-2 py-1.5 transition hover:bg-slate-50"
              >
                <div className="w-44 truncate text-sm font-semibold text-slate-900">
                  {p.name}
                </div>
                <div className="h-2 min-w-[140px] flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#ffbf01]"
                    style={{ width: `${Math.max(p.pct, p.openCount > 0 ? 2 : 0)}%` }}
                  />
                </div>
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-slate-600">{p.openCount} open</span>
                  <span
                    className={`w-12 text-right font-medium ${
                      p.lateCount > 0 ? 'text-rose-600' : 'text-slate-400'
                    }`}
                  >
                    {p.lateCount > 0 ? `${p.lateCount} late` : ''}
                  </span>
                  <span className="w-10 text-right font-bold text-slate-900">
                    {p.pct}%
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* 2x2 Grid: Last 30 days, Status distribution, Workload, Needs attention */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Last30DaysPanel data={data.last30Days} />
        <StatusDistributionPanel dist={data.statusDistribution} />
        <WorkloadPanel workload={data.workload} />
        <NeedsAttentionPanel attention={data.attention} />
      </div>

      {/* Bottom 2-column Per-Project Task Cards */}
      {(data.projectCards ?? []).length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-700">No active projects yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Create your first project to start tracking tasks, milestones, and deliverables.
          </p>
          <Link
            to="/projects"
            className="mt-3 inline-flex items-center rounded-lg bg-[#1d153d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2b2057]"
          >
            Go to Projects
          </Link>
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {(data.projectCards ?? []).map((card: any) => (
          <div
            key={card.id}
            className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-sm"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-[#1d153d]">
                  {card.code}
                </span>
                <span className="font-bold text-slate-900">{card.name}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {card.totalOpen} tasks
                </span>
                <Link
                  to={`/projects/${card.id}`}
                  className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open Tasks →
                </Link>
              </div>
            </div>

            {card.tasks.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                <CheckCircle2 className="mb-2 h-6 w-6 text-emerald-500" />
                <p className="text-xs text-slate-500">
                  No open tasks in this project.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {card.tasks.map((t: any) => (
                  <Link
                    key={t.id}
                    to={`/projects/${card.id}?task=${t.id}`}
                    className="block px-5 py-3 transition hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#1d153d]">
                          #{t.code}
                        </span>
                        <span className="truncate text-sm font-medium text-slate-900">
                          {t.title}
                        </span>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#1d153d] text-[10px] font-bold text-white">
                          {t.assigneeInitial}
                        </span>
                        {t.assigneeName}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          STATUS_PILL[t.status] ?? 'bg-slate-100'
                        }`}
                      >
                        {t.status.replace(/_/g, ' ')}
                      </span>
                      {t.dueDate && (
                        <span
                          className={`inline-flex items-center gap-1 ${
                            t.isOverdue ? 'font-medium text-rose-600' : ''
                          }`}
                        >
                          <Calendar className="h-3 w-3" />
                          {formatShortDate(t.dueDate)}
                        </span>
                      )}
                      {t.priority > 0 && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                          P{t.priority}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      )}
    </div>
  );
};
