import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search } from 'lucide-react';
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

const STATUS_ORDER: Record<string, number> = {
  OPEN: 1,
  WORK_IN_PROGRESS: 2,
  IN_REVIEW: 3,
  DONE: 4,
};

type SortKey = 'code' | 'project' | 'title' | 'owner' | 'priority' | 'status' | 'dueDate';

export const MyTasksPage: React.FC = () => {
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [projectId, setProjectId] = useState('');
  const [view, setView] = useState<'all' | 'open' | 'closed' | 'overdue' | 'my'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('priority');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const qs = filtersToQueryString(filters);
  const activeCount = countActiveFilters(filters);

  const { data: projects = [] } = useQuery({
    queryKey: ['projects', 'all'],
    queryFn: () => apiFetch<Array<{ id: number; code: string; name: string }>>('/projects?filter=all'),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<Array<{ id: number; displayName: string }>>('/users'),
  });

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ['all-tasks', view, projectId, search, qs],
    queryFn: () => {
      const params = new URLSearchParams(qs);
      params.set('view', view);
      if (projectId) params.set('projectId', projectId);
      if (search.trim()) params.set('search', search.trim());
      return apiFetch<any[]>(`/tasks?${params.toString()}`);
    },
  });

  const sortedTasks = useMemo(() => {
    const copy = [...tasks];
    const dir = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortBy) {
        case 'code':
          return dir * String(a.code ?? '').localeCompare(String(b.code ?? ''));
        case 'project':
          return dir * String(a.project?.name ?? '').localeCompare(String(b.project?.name ?? ''));
        case 'title':
          return dir * String(a.title ?? '').localeCompare(String(b.title ?? ''));
        case 'owner':
          return (
            dir *
            String(a.assignee?.displayName ?? 'Unassigned').localeCompare(
              String(b.assignee?.displayName ?? 'Unassigned'),
            )
          );
        case 'priority':
          return dir * ((a.priority ?? 99) - (b.priority ?? 99));
        case 'status':
          return dir * ((STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99));
        case 'dueDate': {
          const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          return dir * (da - db);
        }
        default:
          return 0;
      }
    });
    return copy;
  }, [tasks, sortBy, sortDir]);

  const toggleSort = (col: SortKey) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const SortIcon: React.FC<{ col: SortKey }> = ({ col }) => {
    if (sortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-[#1d153d]" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[#1d153d]" />
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="w-48 rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-[#1d153d] focus:outline-none sm:w-56"
            />
          </div>

          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Filter by project"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>

          <select
            value={view}
            onChange={(e) => setView(e.target.value as any)}
            aria-label="Task scope"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="all">All Tasks</option>
            <option value="open">All Open</option>
            <option value="closed">All Closed</option>
            <option value="overdue">Overdue</option>
            <option value="my">Assigned to Me</option>
          </select>

          <button
            type="button"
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

        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span>
            Showing <strong className="text-slate-800">{sortedTasks.length}</strong> task(s)
          </span>
          <div className="flex items-center gap-1.5">
            <span>Sort:</span>
            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [k, d] = e.target.value.split(':');
                setSortBy(k as SortKey);
                setSortDir(d as 'asc' | 'desc');
              }}
              aria-label="Sort tasks"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              <option value="priority:asc">Priority (P0 → P10)</option>
              <option value="priority:desc">Priority (P10 → P0)</option>
              <option value="dueDate:asc">Due Date (Earliest)</option>
              <option value="dueDate:desc">Due Date (Latest)</option>
              <option value="status:asc">Status</option>
              <option value="project:asc">Project (A → Z)</option>
              <option value="owner:asc">Owner (A → Z)</option>
              <option value="code:asc">Code (A → Z)</option>
            </select>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading tasks...
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          {/* Mobile stacked cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {sortedTasks.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No tasks match the current filters.
              </div>
            ) : (
              sortedTasks.map((t) => (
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
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        STATUS_PILL[t.status] ?? 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {t.status.replace(/_/g, ' ')}
                    </span>
                    <span>{t.assignee?.displayName ?? 'Unassigned'}</span>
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
                  {(
                    [
                      ['code', 'Code'],
                      ['project', 'Project'],
                      ['title', 'Title'],
                      ['owner', 'Owner'],
                      ['priority', 'Priority'],
                      ['status', 'Status'],
                      ['dueDate', 'Due Date'],
                    ] as Array<[SortKey, string]>
                  ).map(([key, label]) => (
                    <th key={key} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort(key)}
                        className="inline-flex items-center gap-1 uppercase hover:text-[#1d153d]"
                      >
                        {label}
                        <SortIcon col={key} />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedTasks.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No tasks match the current filters.
                    </td>
                  </tr>
                ) : (
                  sortedTasks.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#1d153d]">
                        <Link
                          to={`/projects/${t.projectId}?task=${t.id}`}
                          className="hover:underline"
                        >
                          {t.code}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <Link
                          to={`/projects/${t.projectId}`}
                          className="hover:text-[#1d153d] hover:underline"
                        >
                          {t.project.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <Link
                          to={`/projects/${t.projectId}?task=${t.id}`}
                          className="hover:underline"
                        >
                          {t.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {t.assignee?.displayName ?? 'Unassigned'}
                      </td>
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
        owners={users.map((u) => ({ userId: u.id, displayName: u.displayName }))}
        onApply={setFilters}
        onClose={() => setFilterOpen(false)}
      />
    </div>
  );
};
