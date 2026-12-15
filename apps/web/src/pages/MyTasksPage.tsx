import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Filter } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  countActiveFilters,
  EMPTY_TASK_FILTERS,
  FilterDrawer,
  filtersToQueryString,
  TaskFilters,
} from '../components/FilterDrawer';

const STATUS_PILL: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700',
  WORK_IN_PROGRESS: 'bg-blue-100 text-blue-800',
  IN_REVIEW: 'bg-amber-100 text-amber-800',
  DONE: 'bg-emerald-100 text-emerald-800',
};

export const MyTasksPage: React.FC = () => {
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);

  const qs = filtersToQueryString(filters);
  const activeCount = countActiveFilters(filters);

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ['my-tasks', qs],
    queryFn: () => apiFetch<any[]>(`/tasks/my${qs ? `?${qs}` : ''}`),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-slate-600">
          Showing <strong>{tasks.length}</strong> task(s) assigned to you
        </div>
        <button
          onClick={() => setFilterOpen(true)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            activeCount > 0
              ? 'border-[#1d153d] bg-[#1d153d] text-white'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Filter className="h-3.5 w-3.5" />
          Filter{activeCount > 0 ? ` (${activeCount})` : ''}
        </button>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading your tasks...
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          {/* Mobile stacked cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {tasks.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No matching tasks assigned to you.
              </div>
            ) : (
              tasks.map((t) => (
                <Link
                  key={`mob-${t.id}`}
                  to={`/projects/${t.projectId}?task=${t.id}`}
                  className="block space-y-1.5 p-4 hover:bg-slate-50"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-bold text-[#1d153d]">
                      {t.code} · {t.project.name}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold">
                      P{t.priority}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {t.title}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        STATUS_PILL[t.status] ?? 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {t.status.replace(/_/g, ' ')}
                    </span>
                    {t.dueDate && <span>Due {t.dueDate.slice(0, 10)}</span>}
                  </div>
                </Link>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Due Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No matching tasks assigned to you.
                  </td>
                </tr>
              ) : (
                tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs font-bold text-[#1d153d]">
                      <Link to={`/projects/${t.projectId}?task=${t.id}`} className="hover:underline">
                        {t.code}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{t.project.name}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{t.title}</td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold">
                        P{t.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_PILL[t.status] ?? 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {t.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {t.dueDate ? t.dueDate.slice(0, 10) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <FilterDrawer
        open={filterOpen}
        initialFilters={filters}
        onApply={setFilters}
        onClose={() => setFilterOpen(false)}
      />
    </div>
  );
};
