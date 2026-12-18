import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { io } from 'socket.io-client';
import { Plus, Search, X, Filter } from 'lucide-react';
import { apiFetch, ApiError, AuthUser } from '../lib/api';
import { TaskDrawer } from '../components/TaskDrawer';
import { ProjectGantt } from '../components/ProjectGantt';
import { useToast } from '../components/Toast';
import {
  Last30DaysPanel,
  NeedsAttentionPanel,
  StatusDistributionPanel,
  WorkloadPanel,
} from '../components/DashboardPanels';
import {
  countActiveFilters,
  EMPTY_TASK_FILTERS,
  FilterDrawer,
  filtersToQueryString,
  TaskFilters,
} from '../components/FilterDrawer';

const COLUMNS = [
  { status: 'OPEN', label: 'Open', accent: 'border-slate-300' },
  {
    status: 'WORK_IN_PROGRESS',
    label: 'Work in Progress',
    accent: 'border-blue-400',
  },
  { status: 'IN_REVIEW', label: 'In Review', accent: 'border-amber-400' },
  { status: 'DONE', label: 'Done', accent: 'border-emerald-400' },
] as const;

export const ProjectWorkspacePage: React.FC = () => {
  const { projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const pid = Number(projectId);
  const qc = useQueryClient();
  const { notify } = useToast();

  const [mode, setMode] = useState<
    | 'board'
    | 'list'
    | 'gantt'
    | 'dashboard'
    | 'reports'
    | 'timesheets'
    | 'settings'
  >('board');
  const [view, setView] = useState<'open' | 'closed' | 'all' | 'overdue' | 'my'>('all');
  const [sortBy, setSortBy] = useState('priority:asc');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(() => {
    const t = searchParams.get('task');
    return t ? Number(t) : null;
  });

  useEffect(() => {
    const t = searchParams.get('task');
    if (t && !Number.isNaN(Number(t))) {
      setSelectedTaskId(Number(t));
    }
  }, [searchParams]);

  const openTask = (id: number) => {
    setSelectedTaskId(id);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('task', String(id));
      return next;
    });
  };

  const closeTask = () => {
    setSelectedTaskId(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('task');
      return next;
    });
  };
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    if (!showCreate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCreate(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCreate]);
  const [boardError, setBoardError] = useState<string | null>(null);

  // Create task form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [createAssigneeId, setCreateAssigneeId] = useState('');
  const [createTaskListId, setCreateTaskListId] = useState('');
  const [createPriority, setCreatePriority] = useState('5');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  const { data: authMe } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<AuthUser>('/auth/me'),
  });

  const {
    data: project,
    isLoading: projectLoading,
    isError: projectError,
  } = useQuery({
    queryKey: ['project', pid],
    queryFn: () => apiFetch<any>(`/projects/${pid}`),
    enabled: !Number.isNaN(pid),
  });

  const { data: membersData } = useQuery({
    queryKey: ['project-members', pid],
    queryFn: () => apiFetch<{ members: any[] }>(`/projects/${pid}/members`),
    enabled: !Number.isNaN(pid),
  });

  const myProjectRole =
    membersData?.members?.find((m: any) => m.userId === authMe?.id)?.role ?? null;
  const isAdmin = authMe?.appRole === 'ADMINISTRATOR';
  const isLeadOrPm =
    isAdmin ||
    myProjectRole === 'PROJECT_MANAGER' ||
    myProjectRole === 'TEAM_LEAD';
  const canCreateTask = Boolean(authMe) && isLeadOrPm;
  const canManageSettings = Boolean(authMe) && isLeadOrPm;
  const canReviewReports = Boolean(authMe) && isLeadOrPm;

  const { data: hierarchyData } = useQuery({
    queryKey: ['project-hierarchy', pid],
    queryFn: () => apiFetch<{ milestones: any[]; taskLists: any[] }>(`/projects/${pid}/hierarchy`),
    enabled: !Number.isNaN(pid),
  });

  const filterQs = filtersToQueryString(filters);
  const activeFilterCount = countActiveFilters(filters);

  const { data: rawTasks = [] } = useQuery({
    queryKey: ['project-tasks', pid, view, search, filterQs],
    queryFn: () =>
      apiFetch<any[]>(
        `/projects/${pid}/tasks?view=${view}&search=${encodeURIComponent(search)}${
          filterQs ? `&${filterQs}` : ''
        }`,
      ),
    enabled: !Number.isNaN(pid),
  });

  const tasks = useMemo(() => {
    const copy = [...rawTasks];
    const [field, dir] = sortBy.split(':');
    const mult = dir === 'desc' ? -1 : 1;
    copy.sort((a, b) => {
      if (field === 'priority') return mult * ((a.priority ?? 99) - (b.priority ?? 99));
      if (field === 'code') return mult * String(a.code ?? '').localeCompare(String(b.code ?? ''));
      if (field === 'title') return mult * String(a.title ?? '').localeCompare(String(b.title ?? ''));
      if (field === 'dueDate') {
        const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        return mult * (da - db);
      }
      return 0;
    });
    return copy;
  }, [rawTasks, sortBy]);

  // Live board updates via Socket.IO
  useEffect(() => {
    if (Number.isNaN(pid)) return;
    const socket = io('/', { withCredentials: true });
    socket.emit('project:join', { projectId: pid });

    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['project-tasks', pid] });
    };
    socket.on('task:created', refresh);
    socket.on('task:updated', refresh);
    socket.on('task:moved', refresh);
    socket.on('task:deleted', refresh);

    return () => {
      socket.emit('project:leave', { projectId: pid });
      socket.disconnect();
    };
  }, [pid, qc]);

  const moveMutation = useMutation({
    mutationFn: ({ taskId, status }: { taskId: number; status: string }) =>
      apiFetch(`/tasks/${taskId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setBoardError(null);
      qc.invalidateQueries({ queryKey: ['project-tasks', pid] });
    },
    onError: (err) => {
      setBoardError(err instanceof ApiError ? err.message : 'Move refused');
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/projects/${pid}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          description: description || undefined,
          assigneeId: createAssigneeId ? Number(createAssigneeId) : undefined,
          taskListId: createTaskListId ? Number(createTaskListId) : undefined,
          priority: Number(createPriority) || 5,
          startDate: startDate || undefined,
          dueDate: dueDate || undefined,
        }),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setCreateAssigneeId('');
      setCreateTaskListId('');
      setCreatePriority('5');
      setStartDate('');
      setDueDate('');
      setCreateError(null);
      notify('Task created');
      qc.invalidateQueries({ queryKey: ['project-tasks', pid] });
    },
    onError: (err) => {
      setCreateError(err instanceof ApiError ? err.message : 'Failed');
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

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

  if (projectLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading project workspace...
      </div>
    );
  }

  if (projectError || !project) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700">
        <p>Project not found or you do not have access.</p>
        <Link
          to="/projects"
          className="mt-3 inline-flex items-center rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
        >
          Back to Projects
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Breadcrumb & Project Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link to="/projects" className="hover:text-[#1d153d] hover:underline">
              Projects
            </Link>
            <span>›</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-800">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {project?.name}
            </span>
            <span className="font-mono font-bold text-[#1d153d]">
              {project?.code}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search all tasks..."
              className="h-9 w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs font-medium text-slate-700 placeholder:text-slate-400 focus:border-[#1d153d] focus:outline-none"
            />
          </div>

          <select
            value={view}
            onChange={(e) => setView(e.target.value as any)}
            aria-label="Task scope"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="open">All Open</option>
            <option value="closed">All Closed</option>
            <option value="all">All Tasks</option>
            <option value="overdue">Overdue</option>
            <option value="my">My Tasks</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort tasks"
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="priority:asc">Sort: Priority (P0 → P10)</option>
            <option value="priority:desc">Sort: Priority (P10 → P0)</option>
            <option value="dueDate:asc">Sort: Due Date (Earliest)</option>
            <option value="dueDate:desc">Sort: Due Date (Latest)</option>
            <option value="code:asc">Sort: Code (A → Z)</option>
            <option value="title:asc">Sort: Title (A → Z)</option>
          </select>

          <button
            type="button"
            onClick={() => setFilterOpen(true)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
              activeFilterCount > 0
                ? 'border-[#1d153d] bg-[#1d153d] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>

          <div className="inline-flex h-9 flex-wrap items-center rounded-lg border border-slate-200 bg-white p-1">
            {(
              [
                ['dashboard', 'Dashboard'],
                ['board', 'Board'],
                ['list', 'List'],
                ['gantt', 'Gantt'],
                ['reports', 'Reports'],
                ['timesheets', 'Timesheets'],
                ...(canManageSettings ? ([['settings', 'Settings']] as const) : []),
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold transition ${
                  mode === m ? 'bg-[#1d153d] text-white' : 'text-slate-600 hover:text-[#1d153d]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {canCreateTask && (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1d153d] px-3.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
            >
              <Plus className="h-3.5 w-3.5 text-[#ffbf01]" />
              New Task
            </button>
          )}
        </div>
      </div>

      {boardError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700">
          {boardError}
        </div>
      )}

      {/* Board View */}
      {mode === 'board' && (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((col) => (
              <BoardColumn
                key={col.status}
                status={col.status}
                label={col.label}
                accent={col.accent}
                tasks={tasks.filter((t) => t.status === col.status)}
                onSelectTask={setSelectedTaskId}
              />
            ))}
          </div>
        </DndContext>
      )}

      {/* List View */}
      {mode === 'list' && (
        <GroupedTaskList
          tasks={tasks}
          members={membersData?.members ?? []}
          taskLists={hierarchyData?.taskLists ?? []}
          groupByTaskList={filters.taskListIds.length > 0}
          onSelectTask={openTask}
          onAddTaskInGroup={(taskListId) => {
            setCreateTaskListId(taskListId ? String(taskListId) : '');
            setShowCreate(true);
          }}
          onMoveStatus={(taskId, status) => moveMutation.mutate({ taskId, status })}
          onUpdateTask={async (taskId, patch) => {
            try {
              await apiFetch(`/tasks/${taskId}`, {
                method: 'PATCH',
                body: JSON.stringify(patch),
              });
              setBoardError(null);
              qc.invalidateQueries({ queryKey: ['project-tasks', pid] });
            } catch (err) {
              setBoardError(err instanceof ApiError ? err.message : 'Update refused');
            }
          }}
        />
      )}

      {mode === 'dashboard' && (
        <ProjectDashboardTab projectId={pid} onSelectTask={setSelectedTaskId} />
      )}
      {mode === 'gantt' && (
        <ProjectGantt
          tasks={tasks}
          onSelectTask={openTask}
          onRescheduleTask={async (taskId, newStart, newDue) => {
            try {
              await apiFetch(`/tasks/${taskId}`, {
                method: 'PATCH',
                body: JSON.stringify({
                  startDate: newStart,
                  dueDate: newDue,
                }),
              });
              setBoardError(null);
              notify(`Rescheduled to ${newStart} → ${newDue}`);
              qc.invalidateQueries({ queryKey: ['project-tasks', pid] });
            } catch (err) {
              const msg =
                err instanceof ApiError ? err.message : 'Reschedule refused';
              setBoardError(msg);
              notify(msg, 'error');
            }
          }}
        />
      )}
      {mode === 'reports' && (
        <ProjectReportsTab
          projectId={pid}
          canReview={canReviewReports}
          onSelectTask={openTask}
        />
      )}
      {mode === 'timesheets' && <ProjectTimesheetsTab projectId={pid} tasks={tasks} />}
      {mode === 'settings' && canManageSettings && project && (
        <ProjectSettingsTab project={project} />
      )}

      {/* Filter Drawer (Zoho-style) */}
      <FilterDrawer
        open={filterOpen}
        initialFilters={filters}
        owners={membersData?.members ?? []}
        taskLists={(hierarchyData?.taskLists ?? []).map((l: any) => ({
          id: l.id,
          title: l.title,
          milestoneTitle: l.milestone?.title ?? null,
        }))}
        onApply={setFilters}
        onClose={() => setFilterOpen(false)}
      />

      {/* Task Drawer */}
      {selectedTaskId !== null && (
        <TaskDrawer
          taskId={selectedTaskId}
          projectId={pid}
          onClose={closeTask}
        />
      )}

      {/* Create Task Modal */}
      {showCreate && (
        <div
          onClick={() => setShowCreate(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#1d153d]">Create Task</h2>
              <button onClick={() => setShowCreate(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            {createError && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {createError}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Title *
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Assignee
                  </label>
                  <select
                    value={createAssigneeId}
                    onChange={(e) => setCreateAssigneeId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  >
                    <option value="">Unassigned</option>
                    {(membersData?.members ?? []).map((m: any) => (
                      <option key={m.userId} value={m.userId}>{m.displayName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Task List
                  </label>
                  <select
                    value={createTaskListId}
                    onChange={(e) => setCreateTaskListId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  >
                    <option value="">None</option>
                    {(hierarchyData?.taskLists ?? []).map((l: any) => (
                      <option key={l.id} value={l.id}>{l.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Priority
                  </label>
                  <select
                    value={createPriority}
                    onChange={(e) => setCreatePriority(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  >
                    {[1,2,3,4,5,6,7,8,9,10].map((p) => (
                      <option key={p} value={p}>P{p}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="rounded-lg bg-[#1d153d] px-4 py-2 text-sm font-semibold text-white"
                >
                  Create Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

const BoardColumn: React.FC<{
  status: string;
  label: string;
  accent: string;
  tasks: any[];
  onSelectTask: (id: number) => void;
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
          <TaskCard key={t.id} task={t} onClick={() => onSelectTask(t.id)} />
        ))}
      </div>
    </div>
  );
};

const TaskCard: React.FC<{ task: any; onClick: () => void }> = ({
  task,
  onClick,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: task.id });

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
      className={`cursor-pointer rounded-lg border border-slate-200 bg-white p-3 shadow-sm transition hover:border-[#1d153d] ${
        isDragging ? 'opacity-60 shadow-lg' : ''
      }`}
    >
      <div className="flex items-center justify-between text-xs">
        <span className="font-mono font-bold text-[#1d153d]">{task.code}</span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
          P{task.priority}
        </span>
      </div>
      <div className="mt-1.5 text-sm font-semibold text-slate-900">
        {task.title}
      </div>
      {task.assignee && (
        <div className="mt-2 text-xs text-slate-500">
          {task.assignee.displayName}
        </div>
      )}
    </div>
  );
};

const KPI_LABELS: Record<string, string> = {
  open: 'Open',
  closed: 'Closed',
  overdue: 'Overdue',
  dueSoon: 'Due Soon',
  unassigned: 'Unassigned',
  inProgress: 'In Progress',
  inReview: 'In Review',
};

const ProjectDashboardTab: React.FC<{
  projectId: number;
  onSelectTask: (id: number) => void;
}> = ({ projectId, onSelectTask }) => {
  const { data } = useQuery({
    queryKey: ['project-dashboard', projectId],
    queryFn: () => apiFetch<any>(`/projects/${projectId}/dashboard`),
  });
  if (!data) return <div className="p-4 text-sm text-slate-500">Loading...</div>;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {Object.entries(data.kpis).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase text-slate-500">
              {KPI_LABELS[k] ?? k}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-[#1d153d]">{String(v)}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Last30DaysPanel data={data.last30Days} />
        <StatusDistributionPanel dist={data.statusDistribution} />
        <WorkloadPanel workload={data.workload} />
        <NeedsAttentionPanel
          attention={data.attention}
          onSelectTask={onSelectTask}
        />
      </div>
    </div>
  );
};

const ProjectGanttTab: React.FC<{
  tasks: any[];
  onSelectTask: (id: number) => void;
}> = ({ tasks, onSelectTask }) => {
  const dated = tasks.filter((t) => t.startDate || t.dueDate);
  if (dated.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        No tasks with start or due dates to display on Gantt.
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-3 text-xs font-bold uppercase text-slate-500">
        Timeline / Gantt View
      </div>
      {dated.map((t) => (
        <div
          key={t.id}
          onClick={() => onSelectTask(t.id)}
          className="flex cursor-pointer items-center gap-4 rounded-lg border border-slate-100 p-2.5 hover:bg-slate-50"
        >
          <span className="w-24 font-mono text-xs font-bold text-[#1d153d]">
            {t.code}
          </span>
          <span className="w-56 truncate text-sm font-medium">{t.title}</span>
          <div className="flex-1 rounded-full bg-slate-100 p-1">
            <div className="rounded-full bg-[#1d153d] px-3 py-0.5 text-[11px] font-semibold text-[#ffbf01]">
              {t.startDate ? t.startDate.slice(0, 10) : '?'} →{' '}
              {t.dueDate ? t.dueDate.slice(0, 10) : '?'}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

const ProjectReportsTab: React.FC<{
  projectId: number;
  canReview: boolean;
  onSelectTask: (id: number) => void;
}> = ({ projectId, canReview, onSelectTask }) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const { data } = useQuery({
    queryKey: ['project-reports', projectId],
    queryFn: () => apiFetch<any>(`/projects/${projectId}/reports`),
  });
  if (!data) return <div className="p-4 text-sm text-slate-500">Loading...</div>;

  const reviewReport = async (reportId: number, action: 'approve' | 'reject') => {
    try {
      await apiFetch(`/reports/${reportId}/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notify(`Completion report ${action === 'approve' ? 'approved' : 'rejected'}`);
      qc.invalidateQueries({ queryKey: ['project-reports', projectId] });
      qc.invalidateQueries({ queryKey: ['project-tasks', projectId] });
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Review failed', 'error');
    }
  };

  const reportPill = (status: string) => {
    if (status === 'APPROVED') return 'bg-emerald-100 text-emerald-800';
    if (status === 'REJECTED') return 'bg-red-100 text-red-700';
    return 'bg-amber-100 text-amber-800';
  };

  const exportExecutiveReport = () => {
    const lines = [
      `# Weekly Executive Report`,
      `Generated: ${new Date().toISOString().slice(0, 10)}`,
      ``,
      `## Completion Reports (${data.reports.length})`,
      ...(data.reports.length === 0
        ? ['- No completion reports submitted yet.']
        : data.reports.map(
            (r: any) =>
              `- **${r.task.code}** ${r.title} — *${r.status}* (by ${r.submitter?.name ?? 'Unknown'})`,
          )),
      ``,
      `## Awaiting Approved Report (${data.awaitingTasks?.length ?? 0})`,
      ...((data.awaitingTasks ?? []).length === 0
        ? ['- All active tasks have approved reports.']
        : (data.awaitingTasks ?? []).map(
            (t: any) =>
              `- **${t.code}** ${t.title} (${t.status}) — ${t.assignee?.name ?? 'Unassigned'}`,
          )),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `executive-report-project-${projectId}.md`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Executive report downloaded');
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#1d153d]">
            Completion Reports ({data.reports.length})
          </h3>
          <button
            type="button"
            onClick={exportExecutiveReport}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#1d153d] hover:bg-slate-50"
          >
            Export Executive Report (.md)
          </button>
        </div>
        {data.reports.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            No completion reports submitted yet. Open a task and submit a report from its Reports tab.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-sm">
            {data.reports.map((r: any) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTask(r.task.id)}
                      className="font-mono text-xs font-bold text-[#1d153d] hover:underline"
                    >
                      {r.task.code}
                    </button>
                    <span className="font-semibold text-slate-900">{r.title}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    Submitted by {r.submitter?.name ?? 'Unknown'}
                    {r.submittedAt ? ` on ${r.submittedAt.slice(0, 10)}` : ''}
                    {r.file ? ` · Attachment: ${r.file.originalName}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${reportPill(
                      r.status,
                    )}`}
                  >
                    {r.status.replace(/_/g, ' ')}
                  </span>
                  {canReview && r.status === 'PENDING_REVIEW' && (
                    <>
                      <button
                        type="button"
                        onClick={() => reviewReport(r.id, 'approve')}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewReport(r.id, 'reject')}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {data.awaitingTasks && data.awaitingTasks.length > 0 && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-[#1d153d]">
            Awaiting Approved Completion Report ({data.awaitingTasks.length})
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {data.awaitingTasks.map((t: any) => (
              <div key={t.id} className="flex items-center justify-between py-2">
                <button
                  type="button"
                  onClick={() => onSelectTask(t.id)}
                  className="text-left hover:underline"
                >
                  <span className="font-mono font-bold text-[#1d153d]">
                    {t.code}
                  </span>{' '}
                  <span className="font-medium text-slate-800">{t.title}</span>
                </button>
                <span className="text-slate-500">
                  {t.assignee?.name ?? 'Unassigned'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const ProjectTimesheetsTab: React.FC<{ projectId: number; tasks: any[] }> = ({
  projectId,
  tasks,
}) => {
  const qc = useQueryClient();
  const [weekStart, setWeekStart] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [taskId, setTaskId] = useState('');
  const [workDate, setWorkDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [hours, setHours] = useState('1.0');
  const [err, setErr] = useState<string | null>(null);

  const { data: sheet } = useQuery({
    queryKey: ['timesheet', projectId, weekStart],
    queryFn: () =>
      apiFetch<any>(`/projects/${projectId}/timesheets?weekStart=${weekStart}`),
  });

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <input
            type="date"
            value={weekStart}
            onChange={(e) => setWeekStart(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">
            {sheet?.state ?? 'DRAFT'}
          </span>
        </div>
        <a
          href={`/api/projects/${projectId}/timesheets/export.csv`}
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Export CSV
        </a>
      </div>

      {err && (
        <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {err}
        </div>
      )}

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const existing = (sheet?.entries ?? []).map((en: any) => ({
              taskId: en.taskId,
              workDate: en.workDate.slice(0, 10),
              hours: en.hours,
              billable: en.billable,
            }));
            await apiFetch(`/projects/${projectId}/timesheets`, {
              method: 'PUT',
              body: JSON.stringify({
                weekStart,
                entries: [
                  ...existing,
                  { taskId: Number(taskId), workDate, hours, billable: true },
                ],
              }),
            });
            setErr(null);
            qc.invalidateQueries({ queryKey: ['timesheet', projectId, weekStart] });
          } catch (e2) {
            setErr(e2 instanceof ApiError ? e2.message : 'Save failed');
          }
        }}
        className="flex flex-wrap gap-2"
      >
        <select
          required
          value={taskId}
          onChange={(e) => setTaskId(e.target.value)}
          className="min-w-[180px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">Select task...</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.code} — {t.title}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={workDate}
          onChange={(e) => setWorkDate(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <input
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          placeholder="Hours"
          className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <button
          type="submit"
          className="rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white"
        >
          Log Hours
        </button>
        {sheet?.id && sheet?.state === 'DRAFT' && (
          <button
            type="button"
            onClick={async () => {
              await apiFetch(`/timesheets/${sheet.id}/submit`, { method: 'POST' });
              qc.invalidateQueries({ queryKey: ['timesheet', projectId, weekStart] });
            }}
            className="rounded-lg bg-[#ffbf01] px-4 py-1.5 text-xs font-bold text-[#1d153d]"
          >
            Submit Week
          </button>
        )}
      </form>

      <div className="divide-y divide-slate-100 text-sm">
        {(sheet?.entries ?? []).map((en: any) => (
          <div key={en.id} className="flex justify-between py-2">
            <span>
              {en.workDate.slice(0, 10)} ·{' '}
              <strong className="font-mono">{en.task.code}</strong> {en.task.title}
            </span>
            <span className="font-bold">{Number(en.hours).toFixed(2)}h</span>
          </div>
        ))}
      </div>

      <ManagerTimesheetApprovals projectId={projectId} />
    </div>
  );
};

const ManagerTimesheetApprovals: React.FC<{ projectId: number }> = ({ projectId }) => {
  const qc = useQueryClient();
  const [rejectNote, setRejectNote] = useState('');
  const { data: pending = [], isError } = useQuery({
    queryKey: ['pending-timesheets', projectId],
    queryFn: () => apiFetch<any[]>(`/projects/${projectId}/timesheets/pending`),
    retry: false,
  });

  if (isError || pending.length === 0) return null;

  return (
    <div className="mt-6 border-t border-slate-200 pt-4">
      <h4 className="mb-2 text-xs font-bold uppercase text-[#1d153d]">
        Pending Timesheet Approvals
      </h4>
      <div className="space-y-2 text-sm">
        {pending.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
            <div>
              <span className="font-semibold">{s.userDisplay}</span> · Week{' '}
              {s.weekStart.slice(0, 10)} ({s.totalHours.toFixed(2)}h)
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  await apiFetch(`/timesheets/${s.id}/review`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'APPROVED' }),
                  });
                  qc.invalidateQueries({ queryKey: ['pending-timesheets', projectId] });
                }}
                className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white"
              >
                Approve
              </button>
              <input
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Note..."
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              />
              <button
                onClick={async () => {
                  await apiFetch(`/timesheets/${s.id}/review`, {
                    method: 'POST',
                    body: JSON.stringify({ decision: 'REJECTED', note: rejectNote || 'Rejected' }),
                  });
                  setRejectNote('');
                  qc.invalidateQueries({ queryKey: ['pending-timesheets', projectId] });
                }}
                className="rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white"
              >
                Reject
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const ProjectSettingsTab: React.FC<{ project: any }> = ({ project }) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [name, setName] = useState(project.name || '');
  const [description, setDescription] = useState(project.description || '');
  const [isActive, setIsActive] = useState(Boolean(project.isActive));
  const [isPrivate, setIsPrivate] = useState(Boolean(project.isPrivate));
  const [startDate, setStartDate] = useState(project.startDate ? project.startDate.slice(0, 10) : '');
  const [endDate, setEndDate] = useState(project.endDate ? project.endDate.slice(0, 10) : '');
  const [autoReschedule, setAutoReschedule] = useState(Boolean(project.autoReschedule));
  const [autoRenumberPriority, setAutoRenumberPriority] = useState(Boolean(project.autoRenumberPriority));
  const [overdueFlagDays, setOverdueFlagDays] = useState(project.overdueFlagDays ? String(project.overdueFlagDays) : '');
  const [overdueFlagColor, setOverdueFlagColor] = useState(project.overdueFlagColor || '#ef4444');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [mTitle, setMTitle] = useState('');
  const [lTitle, setLTitle] = useState('');
  const [lMilestoneId, setLMilestoneId] = useState('');

  const { data: hierarchy } = useQuery({
    queryKey: ['project-hierarchy', project.id],
    queryFn: () =>
      apiFetch<{ milestones: any[]; taskLists: any[] }>(
        `/projects/${project.id}/hierarchy`,
      ),
  });

  const refreshHierarchy = () => {
    qc.invalidateQueries({ queryKey: ['project-hierarchy', project.id] });
    qc.invalidateQueries({ queryKey: ['project-tasks', project.id] });
  };

  return (
    <div className="space-y-6">
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await apiFetch(`/projects/${project.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: name.trim(),
              description: description || null,
              isActive,
              isPrivate,
              startDate: startDate || null,
              endDate: endDate || null,
              autoReschedule,
              autoRenumberPriority,
              overdueFlagDays: overdueFlagDays ? Number(overdueFlagDays) : null,
              overdueFlagColor: overdueFlagDays ? overdueFlagColor : null,
            }),
          });
          setMsg({ type: 'ok', text: 'Project settings saved.' });
          notify('Project settings saved');
          qc.invalidateQueries({ queryKey: ['project', project.id] });
          qc.invalidateQueries({ queryKey: ['projects'] });
        } catch (err) {
          const text = err instanceof ApiError ? err.message : 'Save failed';
          setMsg({ type: 'err', text });
          notify(text, 'error');
        }
      }}
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 text-sm shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#1d153d]">
            Project Settings
          </h3>
          <p className="text-xs text-slate-500">
            Manage project details, visibility, schedule dates, and automation rules.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded bg-indigo-50 px-2.5 py-1 font-bold text-[#1d153d]">
            Code: {project.code}
          </span>
          <span className="rounded bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
            Type: {project.projectType}
          </span>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
            msg.type === 'err'
              ? 'border border-red-200 bg-red-50 text-red-700'
              : 'border border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Project Name *
          </label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Project Status
          </label>
          <select
            value={isActive ? 'active' : 'archived'}
            onChange={(e) => setIsActive(e.target.value === 'active')}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Start Date
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            End Date
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Visibility
          </label>
          <select
            value={isPrivate ? 'private' : 'shared'}
            onChange={(e) => setIsPrivate(e.target.value === 'private')}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="shared">Shared (Team Members)</option>
            <option value="private">Private</option>
          </select>
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-slate-600">
          Description
        </label>
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="space-y-2.5 rounded-xl bg-slate-50 p-4">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Workflow & Automation Rules
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={autoReschedule}
            onChange={(e) => setAutoReschedule(e.target.checked)}
          />
          Enable Automatic Dependency Rescheduling
        </label>
        <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={autoRenumberPriority}
            onChange={(e) => setAutoRenumberPriority(e.target.checked)}
          />
          Keep Priority Queue Gap-Free on Changes
        </label>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label className="text-xs font-semibold text-slate-600">
            Flag Overdue After (Days):
            <input
              type="number"
              min={1}
              value={overdueFlagDays}
              onChange={(e) => setOverdueFlagDays(e.target.value)}
              className="ml-2 w-20 rounded border border-slate-300 bg-white px-2 py-1"
              placeholder="Off"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            Flag Colour:
            <input
              type="color"
              value={overdueFlagColor}
              onChange={(e) => setOverdueFlagColor(e.target.value)}
            />
          </label>
        </div>
      </div>

      <button
        type="submit"
        className="rounded-lg bg-[#1d153d] px-5 py-2 text-xs font-semibold text-white hover:bg-[#2b2057]"
      >
        Save Project Settings
      </button>
    </form>

    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
      <div className="border-b border-slate-100 pb-3">
        <h3 className="text-sm font-bold uppercase tracking-wider text-[#1d153d]">
          Milestones &amp; Task Lists
        </h3>
        <p className="text-xs text-slate-500">
          Create and organize milestones and task lists. Filter tasks by task list from the Filter drawer in Board, List, or Gantt.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3 md:grid-cols-2">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!mTitle.trim()) return;
            try {
              await apiFetch(`/projects/${project.id}/milestones`, {
                method: 'POST',
                body: JSON.stringify({ title: mTitle.trim() }),
              });
              setMTitle('');
              notify('Milestone created');
              refreshHierarchy();
            } catch (err) {
              notify(err instanceof ApiError ? err.message : 'Failed to create milestone', 'error');
            }
          }}
          className="flex gap-2"
        >
          <input
            required
            value={mTitle}
            onChange={(e) => setMTitle(e.target.value)}
            placeholder="New milestone title..."
            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#1d153d] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
          >
            + Milestone
          </button>
        </form>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!lTitle.trim()) return;
            try {
              await apiFetch(`/projects/${project.id}/task-lists`, {
                method: 'POST',
                body: JSON.stringify({
                  title: lTitle.trim(),
                  milestoneId: lMilestoneId ? Number(lMilestoneId) : null,
                }),
              });
              setLTitle('');
              notify('Task list created');
              refreshHierarchy();
            } catch (err) {
              notify(err instanceof ApiError ? err.message : 'Failed to create task list', 'error');
            }
          }}
          className="flex gap-2"
        >
          <input
            required
            value={lTitle}
            onChange={(e) => setLTitle(e.target.value)}
            placeholder="New task list..."
            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <select
            value={lMilestoneId}
            onChange={(e) => setLMilestoneId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          >
            <option value="">No milestone</option>
            {(hierarchy?.milestones ?? []).map((m: any) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-lg bg-[#1d153d] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
          >
            + Task List
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Milestones ({hierarchy?.milestones?.length ?? 0})
          </div>
          {(hierarchy?.milestones ?? []).length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-3 text-xs text-slate-400">
              No milestones yet.
            </div>
          ) : (
            (hierarchy?.milestones ?? []).map((m: any) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#1d153d]">{m.title}</span>
                  {m.dateReached && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                      Reached
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!m.dateReached && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/projects/${project.id}/milestones/${m.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            dateReached: new Date().toISOString().slice(0, 10),
                          }),
                        });
                        notify('Milestone marked reached');
                        refreshHierarchy();
                      }}
                      className="text-emerald-700 hover:underline"
                    >
                      Mark Reached
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/projects/${project.id}/milestones/${m.id}`, {
                        method: 'DELETE',
                      });
                      notify('Milestone deleted');
                      refreshHierarchy();
                    }}
                    className="text-red-600 hover:underline"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Task Lists ({hierarchy?.taskLists?.length ?? 0})
          </div>
          {(hierarchy?.taskLists ?? []).length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-3 text-xs text-slate-400">
              No task lists yet.
            </div>
          ) : (
            (hierarchy?.taskLists ?? []).map((l: any) => {
              const ms = (hierarchy?.milestones ?? []).find(
                (m: any) => m.id === l.milestoneId,
              );
              return (
                <div
                  key={l.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#1d153d]">{l.title}</span>
                    {ms && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {ms.title}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/projects/${project.id}/task-lists/${l.id}`, {
                        method: 'DELETE',
                      });
                      notify('Task list deleted');
                      refreshHierarchy();
                    }}
                    className="text-red-600 hover:underline"
                  >
                    Delete
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
    </div>
  );
};

const STATUS_PILL_STYLE: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700 border-slate-300',
  WORK_IN_PROGRESS: 'bg-blue-100 text-blue-800 border-blue-300',
  IN_REVIEW: 'bg-amber-100 text-amber-800 border-amber-300',
  DONE: 'bg-emerald-100 text-emerald-800 border-emerald-300',
};

const DroppableListGroup: React.FC<{
  droppableId: string;
  enabled: boolean;
  children: React.ReactNode;
}> = ({ droppableId, enabled, children }) => {
  const { setNodeRef, isOver } = useDroppable({
    id: droppableId,
    disabled: !enabled,
  });
  return (
    <div
      ref={setNodeRef}
      className={`overflow-hidden rounded-xl border bg-white shadow-sm transition ${
        isOver ? 'border-[#ffbf01] ring-2 ring-[#ffbf01]/40' : 'border-slate-200'
      }`}
    >
      {children}
    </div>
  );
};

const DraggableTaskRow: React.FC<{
  taskId: number;
  enabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ taskId, enabled, onClick, children }) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: `list-task-${taskId}`,
      disabled: !enabled,
    });
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;
  return (
    <tr
      ref={setNodeRef}
      style={style}
      {...(enabled ? listeners : {})}
      {...(enabled ? attributes : {})}
      onClick={onClick}
      className={`cursor-pointer hover:bg-slate-50 ${
        isDragging ? 'bg-amber-50/80 opacity-70' : ''
      }`}
    >
      {children}
    </tr>
  );
};

const GroupedTaskList: React.FC<{
  tasks: any[];
  members: any[];
  taskLists?: any[];
  groupByTaskList: boolean;
  onSelectTask: (id: number) => void;
  onAddTaskInGroup: (taskListId: number | null) => void;
  onMoveStatus: (taskId: number, status: string) => void;
  onUpdateTask: (taskId: number, patch: Record<string, unknown>) => void;
}> = ({
  tasks,
  members,
  taskLists = [],
  groupByTaskList,
  onSelectTask,
  onAddTaskInGroup,
  onMoveStatus,
  onUpdateTask,
}) => {
  const [expandedTasks, setExpandedTasks] = useState<Record<number, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const listSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );
  const groups = new Map<string, { taskListId: number | null; items: any[] }>();

  if (groupByTaskList) {
    for (const t of tasks) {
      const key = t.taskList?.title ?? 'General (No Task List)';
      const tlId = t.taskListId ?? null;
      const entry: { taskListId: number | null; items: any[] } = groups.get(key) ?? {
        taskListId: tlId,
        items: [],
      };
      entry.items.push(t);
      groups.set(key, entry);
    }
  } else if (tasks.length > 0) {
    groups.set('All Tasks', { taskListId: null, items: tasks });
  }

  if (tasks.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        No tasks match the current view or filters.
      </div>
    );
  }

  const handleListDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    const taskId = Number(String(active.id).replace('list-task-', ''));
    const overStr = String(over.id);
    if (!overStr.startsWith('list-group-')) return;
    const targetRaw = overStr.replace('list-group-', '');
    const targetListId = targetRaw === 'unassigned' ? null : Number(targetRaw);
    const task = tasks.find((t) => t.id === taskId);
    if (task && (task.taskListId ?? null) !== targetListId) {
      onUpdateTask(taskId, { taskListId: targetListId });
    }
  };

  const toggleSelect = (id: number) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const runBulkUpdate = async (patch: Record<string, unknown>) => {
    await Promise.all(selectedIds.map((id) => onUpdateTask(id, patch)));
    setSelectedIds([]);
  };

  const runBulkStatus = async (status: string) => {
    await Promise.all(selectedIds.map((id) => onMoveStatus(id, status)));
    setSelectedIds([]);
  };

  return (
    <DndContext sensors={listSensors} onDragEnd={handleListDragEnd}>
      <div className="space-y-4">
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1d153d]/20 bg-[#1d153d] px-4 py-2.5 text-xs text-white shadow-md">
            <span className="font-bold text-[#ffbf01]">
              {selectedIds.length} task{selectedIds.length > 1 ? 's' : ''} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                defaultValue=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  runBulkUpdate({
                    assigneeId: e.target.value === 'unassigned' ? null : Number(e.target.value),
                  });
                }}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white [&>option]:text-slate-900"
              >
                <option value="">Assign Owner...</option>
                <option value="unassigned">Unassigned</option>
                {members.map((m: any) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                  </option>
                ))}
              </select>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  runBulkStatus(e.target.value);
                }}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white [&>option]:text-slate-900"
              >
                <option value="">Move Status...</option>
                {COLUMNS.map((c) => (
                  <option key={c.status} value={c.status}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  runBulkUpdate({ priority: Number(e.target.value) });
                }}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white [&>option]:text-slate-900"
              >
                <option value="">Set Priority...</option>
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                  <option key={p} value={p}>
                    P{p}
                  </option>
                ))}
              </select>
              {taskLists.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    runBulkUpdate({
                      taskListId: e.target.value === 'none' ? null : Number(e.target.value),
                    });
                  }}
                  className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white [&>option]:text-slate-900"
                >
                  <option value="">Move to Task List...</option>
                  <option value="none">No Task List</option>
                  {taskLists.map((tl: any) => (
                    <option key={tl.id} value={tl.id}>
                      {tl.title}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="rounded-lg border border-white/20 px-2.5 py-1 font-semibold hover:bg-white/10"
              >
                Clear
              </button>
            </div>
          </div>
        )}
        {Array.from(groups.entries()).map(([groupName, { taskListId, items }]) => {
          const doneCount = items.filter((i) => i.status === 'DONE').length;
          const pct = Math.round((doneCount / items.length) * 100);
          const droppableId = `list-group-${taskListId ?? 'unassigned'}`;

          return (
            <DroppableListGroup
              key={groupName}
              droppableId={droppableId}
              enabled={groupByTaskList}
            >
              {groupByTaskList && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-[#1d153d]">
                      {groupName}
                    </span>
                    <span className="text-xs text-slate-500">
                      {doneCount} of {items.length} done
                    </span>
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-xs font-semibold text-slate-600">
                      {pct}%
                    </span>
                  </div>
                </div>
              )}

              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-white text-left text-xs font-semibold uppercase text-slate-400">
                    <tr>
                      <th className="w-8 px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label="Select all tasks in list"
                          checked={items.length > 0 && items.every((i) => selectedIds.includes(i.id))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds((prev) =>
                                Array.from(new Set([...prev, ...items.map((i) => i.id)])),
                              );
                            } else {
                              const itemSet = new Set(items.map((i) => i.id));
                              setSelectedIds((prev) => prev.filter((id) => !itemSet.has(id)));
                            }
                          }}
                        />
                      </th>
                      <th className="px-4 py-2.5">Code</th>
                      <th className="px-4 py-2.5">Task Name</th>
                      <th className="px-4 py-2.5">Owner</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Priority</th>
                      <th className="px-4 py-2.5">Due Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((t) => {
                      const subCount = t.subtasks?.length ?? 0;
                      const isExpanded = Boolean(expandedTasks[t.id]);
                      return (
                        <React.Fragment key={t.id}>
                          <DraggableTaskRow
                            taskId={t.id}
                            enabled={true}
                            onClick={() => onSelectTask(t.id)}
                          >
                            <td
                              className="px-3 py-2.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                aria-label={`Select ${t.code}`}
                                checked={selectedIds.includes(t.id)}
                                onChange={() => toggleSelect(t.id)}
                              />
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#1d153d]">
                              <div className="flex items-center gap-1.5">
                                {subCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedTasks((prev) => ({
                                        ...prev,
                                        [t.id]: !prev[t.id],
                                      }));
                                    }}
                                    title="Toggle subtasks"
                                    className="rounded px-1 text-slate-500 hover:bg-slate-200"
                                  >
                                    {isExpanded ? '▾' : '▸'}
                                  </button>
                                )}
                                <span>{t.code}</span>
                                {subCount > 0 && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                    {subCount}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {t.title}
                            </td>
                            <td
                              className="px-4 py-2.5 text-slate-600"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <select
                                value={t.assigneeId ?? ''}
                                onChange={(e) =>
                                  onUpdateTask(t.id, {
                                    assigneeId: e.target.value
                                      ? Number(e.target.value)
                                      : null,
                                  })
                                }
                                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700"
                              >
                                <option value="">Unassigned</option>
                                {members.map((m: any) => (
                                  <option key={m.userId} value={m.userId}>
                                    {m.displayName}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td
                              className="px-4 py-2.5 text-xs"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <select
                                value={t.status}
                                onChange={(e) => onMoveStatus(t.id, e.target.value)}
                                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                  STATUS_PILL_STYLE[t.status] ??
                                  'border-slate-200 bg-slate-100'
                                }`}
                              >
                                {COLUMNS.map((c) => (
                                  <option key={c.status} value={c.status}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td
                              className="px-4 py-2.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <select
                                value={t.priority}
                                onChange={(e) =>
                                  onUpdateTask(t.id, {
                                    priority: Number(e.target.value),
                                  })
                                }
                                className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700"
                              >
                                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                                  <option key={p} value={p}>
                                    P{p}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-slate-600">
                              {t.dueDate ? t.dueDate.slice(0, 10) : '—'}
                            </td>
                          </DraggableTaskRow>
                          {isExpanded &&
                            (t.subtasks ?? []).map((sub: any) => (
                              <tr
                                key={`sub-${sub.id}`}
                                onClick={() => onSelectTask(t.id)}
                                className="cursor-pointer bg-slate-50/70 hover:bg-slate-100/70"
                              >
                                <td className="py-1.5 pl-10 pr-4 text-[11px] text-slate-400">
                                  ↳
                                </td>
                                <td
                                  colSpan={5}
                                  className="px-4 py-1.5 text-xs text-slate-700"
                                >
                                  <span
                                    className={
                                      sub.status === 'DONE'
                                        ? 'text-slate-400 line-through'
                                        : ''
                                    }
                                  >
                                    {sub.title}
                                  </span>
                                  <span
                                    className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      sub.status === 'DONE'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : sub.status === 'IN_PROGRESS'
                                          ? 'bg-blue-100 text-blue-800'
                                          : 'bg-slate-200/80 text-slate-700'
                                    }`}
                                  >
                                    {sub.status === 'IN_PROGRESS'
                                      ? 'In Progress'
                                      : sub.status === 'DONE'
                                        ? 'Done'
                                        : 'To Do'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile stacked cards */}
              <div className="divide-y divide-slate-100 md:hidden">
                {items.map((t) => (
                  <div
                    key={`mob-${t.id}`}
                    onClick={() => onSelectTask(t.id)}
                    className="space-y-1.5 p-3.5 hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-[#1d153d]">
                        {t.code}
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
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          STATUS_PILL_STYLE[t.status] ??
                          'border-slate-200 bg-slate-100'
                        }`}
                      >
                        {t.status.replace(/_/g, ' ')}
                      </span>
                      <span>{t.assignee?.displayName ?? 'Unassigned'}</span>
                      {t.dueDate && <span>Due {t.dueDate.slice(0, 10)}</span>}
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-2">
                <button
                  type="button"
                  onClick={() => onAddTaskInGroup(taskListId)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#1d153d]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Task
                </button>
              </div>
            </DroppableListGroup>
          );
        })}
      </div>
    </DndContext>
  );
};
