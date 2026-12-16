import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  countActiveFilters,
  EMPTY_TASK_FILTERS,
  FilterDrawer,
  filtersToQueryString,
  TaskFilters,
} from '../components/FilterDrawer';
import { TaskDrawer } from '../components/TaskDrawer';
import { useToast } from '../components/Toast';

const COLUMNS = [
  { status: 'OPEN', label: 'Open', accent: 'border-slate-300' },
  { status: 'WORK_IN_PROGRESS', label: 'Work in Progress', accent: 'border-blue-400' },
  { status: 'IN_REVIEW', label: 'In Review', accent: 'border-amber-400' },
  { status: 'DONE', label: 'Done', accent: 'border-emerald-400' },
] as const;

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
  const qc = useQueryClient();
  const { notify } = useToast();
  const [mode, setMode] = useState<'list' | 'board'>('list');
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [projectId, setProjectId] = useState('');
  const [view, setView] = useState<'all' | 'open' | 'closed' | 'overdue' | 'my'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('priority');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedTask, setSelectedTask] = useState<{ id: number; projectId: number } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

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

  const moveMutation = useMutation({
    mutationFn: ({ taskId, status }: { taskId: number; status: string }) =>
      apiFetch(`/tasks/${taskId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['all-tasks'] });
      notify('Task status updated');
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : 'Status update refused', 'error');
    },
  });

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    const taskId = Number(active.id);
    const targetStatus = String(over.id);
    const task = tasks.find((t) => t.id === taskId);
    if (task && task.status !== targetStatus) {
      moveMutation.mutate({ taskId, status: targetStatus });
    }
  };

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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="h-9 w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs font-medium text-slate-700 placeholder:text-slate-400 focus:border-[#1d153d] focus:outline-none"
            />
          </div>

          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Filter by project"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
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
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="all">All Tasks</option>
            <option value="open">All Open</option>
            <option value="closed">All Closed</option>
            <option value="overdue">Overdue</option>
            <option value="my">Assigned to Me</option>
          </select>

          <select
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(':');
              setSortBy(k as SortKey);
              setSortDir(d as 'asc' | 'desc');
            }}
            aria-label="Sort tasks"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="priority:asc">Sort: Priority (P0 → P10)</option>
            <option value="priority:desc">Sort: Priority (P10 → P0)</option>
            <option value="dueDate:asc">Sort: Due Date (Earliest)</option>
            <option value="dueDate:desc">Sort: Due Date (Latest)</option>
            <option value="status:asc">Sort: Status</option>
            <option value="project:asc">Sort: Project (A → Z)</option>
            <option value="owner:asc">Sort: Owner (A → Z)</option>
            <option value="code:asc">Sort: Code (A → Z)</option>
          </select>

          <button
            type="button"
            onClick={() => setFilterOpen(true)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
              activeCount > 0
                ? 'border-[#1d153d] bg-[#1d153d] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Filter{activeCount > 0 ? ` (${activeCount})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500">
            Showing <strong className="text-slate-800">{sortedTasks.length}</strong> task(s)
          </span>
          <div className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white p-1">
            {(
              [
                ['list', 'List'],
                ['board', 'Board'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`inline-flex h-7 items-center rounded-md px-3 text-xs font-semibold transition ${
                  mode === m ? 'bg-[#1d153d] text-white' : 'text-slate-600 hover:text-[#1d153d]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading tasks...
        </div>
      ) : mode === 'board' ? (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            {COLUMNS.map((col) => (
              <GlobalBoardColumn
                key={col.status}
                status={col.status}
                label={col.label}
                accent={col.accent}
                tasks={sortedTasks.filter((t) => t.status === col.status)}
                onSelectTask={(t) => setSelectedTask({ id: t.id, projectId: t.projectId })}
              />
            ))}
          </div>
        </DndContext>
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
                <button
                  key={`mob-${t.id}`}
                  type="button"
                  onClick={() => setSelectedTask({ id: t.id, projectId: t.projectId })}
                  className="block w-full space-y-1.5 p-4 text-left hover:bg-slate-50"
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
                </button>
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
                    <tr
                      key={t.id}
                      onClick={() => setSelectedTask({ id: t.id, projectId: t.projectId })}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#1d153d]">
                        {t.code}
                      </td>
                      <td
                        className="px-4 py-3 text-slate-600"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Link
                          to={`/projects/${t.projectId}`}
                          className="hover:text-[#1d153d] hover:underline"
                        >
                          {t.project.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {t.title}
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

      {selectedTask !== null && (
        <TaskDrawer
          taskId={selectedTask.id}
          projectId={selectedTask.projectId}
          onClose={() => {
            setSelectedTask(null);
            qc.invalidateQueries({ queryKey: ['all-tasks'] });
          }}
        />
      )}
    </div>
  );
};

const GlobalBoardColumn: React.FC<{
  status: string;
  label: string;
  accent: string;
  tasks: any[];
  onSelectTask: (t: any) => void;
}> = ({ status, label, accent, tasks, onSelectTask }) => {
  const { setNodeRef, isOver } = useDroppable({ id: status });

  return (
    <div
      ref={setNodeRef}
      className={`flex min-h-[420px] flex-col rounded-xl border-t-4 ${accent} bg-slate-100/80 p-3 transition ${
        isOver ? 'ring-2 ring-[#ffbf01]' : ''
      }`}
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
          {label}
        </span>
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">
          {tasks.length}
        </span>
      </div>

      <div className="space-y-2.5">
        {tasks.map((t) => (
          <GlobalBoardCard key={t.id} task={t} onClick={() => onSelectTask(t)} />
        ))}
      </div>
    </div>
  );
};

const GlobalBoardCard: React.FC<{ task: any; onClick: () => void }> = ({
  task,
  onClick,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
  });

  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={onClick}
      className={`cursor-pointer rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition hover:border-[#1d153d]/40 ${
        isDragging ? 'opacity-60 ring-2 ring-[#ffbf01]' : ''
      }`}
    >
      <div className="flex items-center justify-between text-xs">
        <span className="font-mono font-bold text-[#1d153d]">{task.code}</span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
          P{task.priority}
        </span>
      </div>
      <div className="mt-1.5 text-sm font-semibold text-slate-900">{task.title}</div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-[#1d153d]">
          {task.project?.name}
        </span>
        <span>{task.assignee?.displayName ?? 'Unassigned'}</span>
      </div>
    </div>
  );
};
