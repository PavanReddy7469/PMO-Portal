import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Trash2, Copy, Send, Plus, Pencil, Link2 } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { useToast } from './Toast';

interface TaskDrawerProps {
  taskId: number;
  projectId: number;
  onClose: () => void;
}

type DrawerTab =
  | 'details'
  | 'subtasks'
  | 'comments'
  | 'documents'
  | 'reports'
  | 'dependencies'
  | 'history';

const STATUS_BADGES: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700',
  WORK_IN_PROGRESS: 'bg-blue-100 text-blue-800',
  IN_REVIEW: 'bg-amber-100 text-amber-800',
  DONE: 'bg-emerald-100 text-emerald-800',
};

export const TaskDrawer: React.FC<TaskDrawerProps> = ({
  taskId,
  projectId,
  onClose,
}) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [tab, setTab] = useState<DrawerTab>('details');
  const [error, setError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [depTaskId, setDepTaskId] = useState('');
  const [depType, setDepType] = useState<'FS' | 'SS' | 'FF' | 'SF'>('FS');
  const [depLag, setDepLag] = useState('0');
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<number | null>(null);
  const [reportTitle, setReportTitle] = useState('');
  const [reportLink, setReportLink] = useState('');
  const [reportSummary, setReportSummary] = useState('');
  const [rejectNote, setRejectNote] = useState('');

  // Task edit state
  const [editingTask, setEditingTask] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editAssigneeId, setEditAssigneeId] = useState('');
  const [editPriority, setEditPriority] = useState('5');
  const [editMilestoneId, setEditMilestoneId] = useState('');
  const [editTaskListId, setEditTaskListId] = useState('');
  const [editStartDate, setEditStartDate] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editColor, setEditColor] = useState('#3b82f6');

  // Subtask edit state
  const [editingSubtaskId, setEditingSubtaskId] = useState<number | null>(null);
  const [subEditTitle, setSubEditTitle] = useState('');
  const [subEditDesc, setSubEditDesc] = useState('');
  const [subEditStatus, setSubEditStatus] = useState('TODO');
  const [subEditAssigneeId, setSubEditAssigneeId] = useState('');
  const [subEditStart, setSubEditStart] = useState('');
  const [subEditDue, setSubEditDue] = useState('');

  const { data: task, isLoading } = useQuery({
    queryKey: ['task-detail', taskId],
    queryFn: () => apiFetch<any>(`/tasks/${taskId}`),
  });

  const { data: membersData } = useQuery({
    queryKey: ['project-members', projectId],
    queryFn: () => apiFetch<{ members: any[] }>(`/projects/${projectId}/members`),
  });

  const { data: hierarchy } = useQuery({
    queryKey: ['project-hierarchy', projectId],
    queryFn: () => apiFetch<{ milestones: any[]; taskLists: any[] }>(`/projects/${projectId}/hierarchy`),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (task && editingTask) {
      setEditTitle(task.title || '');
      setEditDesc(task.description || '');
      setEditAssigneeId(task.assigneeId ? String(task.assigneeId) : '');
      setEditPriority(String(task.priority ?? 5));
      setEditMilestoneId(task.milestoneId ? String(task.milestoneId) : '');
      setEditTaskListId(task.taskListId ? String(task.taskListId) : '');
      setEditStartDate(task.startDate ? task.startDate.slice(0, 10) : '');
      setEditDueDate(task.dueDate ? task.dueDate.slice(0, 10) : '');
      setEditColor(task.color || '#3b82f6');
    }
  }, [task, editingTask]);

  const { data: files = [] } = useQuery({
    queryKey: ['task-files', taskId],
    queryFn: () => apiFetch<any[]>(`/tasks/${taskId}/files`),
  });

  const { data: deps } = useQuery({
    queryKey: ['task-deps', taskId],
    queryFn: () => apiFetch<any>(`/tasks/${taskId}/dependencies`),
  });

  const { data: projectTasks = [] } = useQuery({
    queryKey: ['project-tasks', projectId, 'all', ''],
    queryFn: () => apiFetch<any[]>(`/projects/${projectId}/tasks?view=all`),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['task-detail', taskId] });
    qc.invalidateQueries({ queryKey: ['project-tasks', projectId] });
  };

  const statusMutation = useMutation({
    mutationFn: (status: string) =>
      apiFetch(`/tasks/${taskId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const duplicateMutation = useMutation({
    mutationFn: () => apiFetch(`/tasks/${taskId}/duplicate`, { method: 'POST' }),
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const addSubtaskMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/tasks/${taskId}/subtasks`, {
        method: 'POST',
        body: JSON.stringify({ title: subtaskTitle }),
      }),
    onSuccess: () => {
      setSubtaskTitle('');
      setError(null);
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const toggleSubtaskMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      apiFetch(`/subtasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: invalidate,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const deleteSubtaskMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/subtasks/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const addCommentMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/tasks/${taskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText }),
      }),
    onSuccess: () => {
      setCommentText('');
      setError(null);
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const addDepMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/tasks/${taskId}/dependencies`, {
        method: 'POST',
        body: JSON.stringify({
          dependsOnTaskId: Number(depTaskId),
          type: depType,
          lagDays: Number(depLag) || 0,
        }),
      }),
    onSuccess: () => {
      setDepTaskId('');
      setError(null);
      qc.invalidateQueries({ queryKey: ['task-deps', taskId] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Task details"
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          {isLoading || !task ? (
            <div className="text-sm text-slate-500">Loading task...</div>
          ) : (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-[#1d153d]">
                  {task.code}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    STATUS_BADGES[task.status] ?? 'bg-slate-100'
                  }`}
                >
                  {task.status.replace(/_/g, ' ')}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                  P{task.priority}
                </span>
              </div>
              <h2 className="mt-1 truncate text-lg font-bold text-slate-900">
                {task.title}
              </h2>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                const url = `${window.location.origin}/projects/${projectId}?task=${taskId}`;
                await navigator.clipboard?.writeText(url).catch(() => {});
                notify('Task link copied!');
              }}
              title="Copy share link (PMO-006)"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
            >
              <Link2 className="h-4 w-4" />
            </button>
            <button
              onClick={() => duplicateMutation.mutate()}
              title="Duplicate task (BR-06)"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        {/* Tab bar */}
        <div className="flex gap-1 border-b border-slate-200 px-6">
          {(
            [
              ['details', 'Details'],
              ['subtasks', `Subtasks (${task?.subtasks?.length ?? 0})`],
              ['comments', `Comments (${task?.comments?.length ?? 0})`],
              ['documents', `Documents (${files.length})`],
              ['reports', `Reports (${task?.deliverables?.length ?? 0})`],
              ['dependencies', 'Dependencies'],
              ['history', 'History'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
                tab === id
                  ? 'border-[#1d153d] text-[#1d153d]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {task && tab === 'details' && (
            <div className="space-y-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  Move Status
                </label>
                <div className="flex flex-wrap gap-2">
                  {(['OPEN', 'WORK_IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        onClick={() => statusMutation.mutate(st)}
                        disabled={task.status === st}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          task.status === st
                            ? 'border-[#1d153d] bg-[#1d153d] text-white'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {st.replace(/_/g, ' ')}
                      </button>
                    ),
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-500">Task Details</div>
                {task.myRole !== 'VIEWER' && (
                  <button
                    onClick={() => setEditingTask((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {editingTask ? 'Cancel Edit' : 'Edit Task'}
                  </button>
                )}
              </div>

              {editingTask ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch(`/tasks/${taskId}`, {
                        method: 'PATCH',
                        body: JSON.stringify({
                          title: editTitle,
                          description: editDesc || null,
                          assigneeId: editAssigneeId ? Number(editAssigneeId) : null,
                          priority: Number(editPriority),
                          milestoneId: editMilestoneId ? Number(editMilestoneId) : null,
                          taskListId: editTaskListId ? Number(editTaskListId) : null,
                          startDate: editStartDate || null,
                          dueDate: editDueDate || null,
                          color: editColor,
                        }),
                      });
                      setError(null);
                      setEditingTask(false);
                      invalidate();
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : 'Update failed');
                    }
                  }}
                  className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm"
                >
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">Title *</label>
                    <input
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">Assignee</label>
                      <select
                        value={editAssigneeId}
                        onChange={(e) => setEditAssigneeId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      >
                        <option value="">Unassigned</option>
                        {(membersData?.members ?? []).map((m: any) => (
                          <option key={m.userId} value={m.userId}>{m.displayName}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">Priority (P1–P10)</label>
                      <select
                        value={editPriority}
                        onChange={(e) => setEditPriority(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      >
                        {[1,2,3,4,5,6,7,8,9,10].map((p) => (
                          <option key={p} value={p}>P{p}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">Milestone</label>
                      <select
                        value={editMilestoneId}
                        onChange={(e) => setEditMilestoneId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      >
                        <option value="">None</option>
                        {(hierarchy?.milestones ?? []).map((m: any) => (
                          <option key={m.id} value={m.id}>{m.title}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">Task List (BR-08)</label>
                      <select
                        value={editTaskListId}
                        onChange={(e) => setEditTaskListId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      >
                        <option value="">None</option>
                        {(hierarchy?.taskLists ?? []).map((l: any) => (
                          <option key={l.id} value={l.id}>{l.title}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-600">
                        <span>Start Date (BR-05)</span>
                        {editStartDate && (
                          <button type="button" onClick={() => setEditStartDate('')} className="text-blue-600 hover:underline">Clear</button>
                        )}
                      </div>
                      <input
                        type="date"
                        value={editStartDate}
                        onChange={(e) => setEditStartDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-600">
                        <span>Due Date (BR-05)</span>
                        {editDueDate && (
                          <button type="button" onClick={() => setEditDueDate('')} className="text-blue-600 hover:underline">Clear</button>
                        )}
                      </div>
                      <input
                        type="date"
                        value={editDueDate}
                        onChange={(e) => setEditDueDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Description (paste or drop images to upload — PMO-028)
                    </label>
                    <textarea
                      rows={3}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      onPaste={async (e) => {
                        const file = e.clipboardData?.files?.[0];
                        if (!file) return;
                        e.preventDefault();
                        const form = new FormData();
                        form.append('file', file);
                        const res = await fetch(`/api/tasks/${taskId}/files`, {
                          method: 'POST',
                          credentials: 'include',
                          body: form,
                        });
                        if (res.ok) {
                          const uploaded = await res.json();
                          const md = file.type.startsWith('image/')
                            ? `\n![${uploaded.originalName}](/api/files/${uploaded.id}/download)\n`
                            : `\n[${uploaded.originalName}](/api/files/${uploaded.id}/download)\n`;
                          setEditDesc((prev) => prev + md);
                          qc.invalidateQueries({ queryKey: ['task-files', taskId] });
                          notify(`Uploaded ${uploaded.originalName}`);
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      Colour
                      <input type="color" value={editColor} onChange={(e) => setEditColor(e.target.value)} />
                    </label>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-4 rounded-xl bg-slate-50 p-4 text-sm">
                    <div>
                      <div className="text-xs text-slate-500">Assignee</div>
                      <div className="font-medium text-slate-900">
                        {task.assignee?.displayName ?? 'Unassigned'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Milestone / List</div>
                      <div className="font-medium text-slate-900">
                        {task.milestone?.title ?? 'Unassigned'}
                        {task.taskList ? ` › ${task.taskList.title}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Start Date</div>
                      <div className="font-medium text-slate-900">
                        {task.startDate ? task.startDate.slice(0, 10) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Due Date</div>
                      <div className="font-medium text-slate-900">
                        {task.dueDate ? task.dueDate.slice(0, 10) : '—'}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-xs font-semibold text-slate-500">
                      Description
                    </div>
                    <div className="whitespace-pre-wrap rounded-xl border border-slate-200 p-4 text-sm text-slate-700">
                      {task.description || 'No description provided.'}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {task && tab === 'subtasks' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (subtaskTitle.trim()) addSubtaskMutation.mutate();
                }}
                className="flex gap-2"
              >
                <input
                  value={subtaskTitle}
                  onChange={(e) => setSubtaskTitle(e.target.value)}
                  placeholder="Add a subtask..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1d153d] px-3.5 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </form>

              <div className="divide-y divide-slate-100">
                {task.subtasks.map((s: any) => (
                  <div key={s.id} className="py-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={s.status === 'DONE'}
                          onChange={(e) =>
                            toggleSubtaskMutation.mutate({
                              id: s.id,
                              status: e.target.checked ? 'DONE' : 'TODO',
                            })
                          }
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-medium ${
                                s.status === 'DONE'
                                  ? 'text-slate-400 line-through'
                                  : 'text-slate-900'
                              }`}
                            >
                              {s.title}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                s.status === 'DONE'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : s.status === 'IN_PROGRESS'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {s.status === 'IN_PROGRESS'
                                ? 'In Progress'
                                : s.status === 'DONE'
                                  ? 'Done'
                                  : 'To Do'}
                            </span>
                          </div>
                          {s.description && (
                            <p className="mt-0.5 text-xs text-slate-500">{s.description}</p>
                          )}
                          {(s.startDate || s.dueDate || s.assignee) && (
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {s.assignee ? `${s.assignee.name} · ` : ''}
                              {s.startDate ? `Start: ${s.startDate.slice(0, 10)}` : ''}
                              {s.startDate && s.dueDate ? ' · ' : ''}
                              {s.dueDate ? `Due: ${s.dueDate.slice(0, 10)}` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="Edit subtask"
                          onClick={() => {
                            if (editingSubtaskId === s.id) {
                              setEditingSubtaskId(null);
                            } else {
                              setEditingSubtaskId(s.id);
                              setSubEditTitle(s.title);
                              setSubEditDesc(s.description || '');
                              setSubEditStatus(s.status || 'TODO');
                              setSubEditAssigneeId(s.assigneeId ? String(s.assigneeId) : '');
                              setSubEditStart(s.startDate ? s.startDate.slice(0, 10) : '');
                              setSubEditDue(s.dueDate ? s.dueDate.slice(0, 10) : '');
                            }
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete subtask"
                          onClick={() => deleteSubtaskMutation.mutate(s.id)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {editingSubtaskId === s.id && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            await apiFetch(`/subtasks/${s.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({
                                title: subEditTitle.trim(),
                                description: subEditDesc || null,
                                status: subEditStatus,
                                assigneeId: subEditAssigneeId ? Number(subEditAssigneeId) : null,
                                startDate: subEditStart || null,
                                dueDate: subEditDue || null,
                              }),
                            });
                            setEditingSubtaskId(null);
                            setError(null);
                            notify('Subtask updated');
                            invalidate();
                          } catch (err) {
                            const msg = err instanceof ApiError ? err.message : 'Update failed';
                            setError(msg);
                            notify(msg, 'error');
                          }
                        }}
                        className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm"
                      >
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-slate-600">
                            Subtask Title *
                          </label>
                          <input
                            required
                            value={subEditTitle}
                            onChange={(e) => setSubEditTitle(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-slate-600">
                            Description
                          </label>
                          <textarea
                            rows={2}
                            value={subEditDesc}
                            onChange={(e) => setSubEditDesc(e.target.value)}
                            placeholder="Subtask description..."
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600">
                              Status
                            </label>
                            <select
                              value={subEditStatus}
                              onChange={(e) => setSubEditStatus(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            >
                              <option value="TODO">To Do</option>
                              <option value="IN_PROGRESS">In Progress</option>
                              <option value="DONE">Done</option>
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600">
                              Assignee
                            </label>
                            <select
                              value={subEditAssigneeId}
                              onChange={(e) => setSubEditAssigneeId(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            >
                              <option value="">Unassigned</option>
                              {(membersData?.members ?? []).map((m: any) => (
                                <option key={m.userId} value={m.userId}>{m.displayName}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600">
                              Start Date
                            </label>
                            <input
                              type="date"
                              value={subEditStart}
                              onChange={(e) => setSubEditStart(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600">
                              Due Date
                            </label>
                            <input
                              type="date"
                              value={subEditDue}
                              onChange={(e) => setSubEditDue(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingSubtaskId(null)}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
                          >
                            Save Subtask
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {task && tab === 'comments' && (
            <div className="space-y-4">
              <div className="space-y-3">
                {task.comments.map((c: any) => (
                  <div key={c.id} className="rounded-xl bg-slate-50 p-3.5">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {c.user.name}
                      </span>
                      <span>{new Date(c.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                      {c.content}
                    </p>
                  </div>
                ))}
              </div>

              <div className="relative">
                {(() => {
                  const match = commentText.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
                  if (!match) return null;
                  const q = match[1].toLowerCase();
                  const suggestions = (membersData?.members ?? []).filter(
                    (m: any) =>
                      !q ||
                      m.displayName.toLowerCase().includes(q) ||
                      (m.name && m.name.toLowerCase().includes(q)),
                  );
                  if (suggestions.length === 0) return null;
                  return (
                    <div className="absolute top-full left-0 z-30 mt-1 max-h-44 w-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                      {suggestions.slice(0, 6).map((m: any) => {
                        const firstName = (m.name || m.displayName).split(' ')[0];
                        return (
                          <button
                            key={m.userId}
                            type="button"
                            onClick={() => {
                              setCommentText((prev) =>
                                prev.replace(/@([a-zA-Z0-9._-]*)$/, `@${firstName} `),
                              );
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-800 hover:bg-slate-100"
                          >
                            <span className="font-semibold">{m.displayName}</span>
                            <span className="text-[10px] text-slate-400">@{firstName}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (commentText.trim()) addCommentMutation.mutate();
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Write a comment... (type @ to mention a teammate)"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1d153d] px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Post
                  </button>
                </form>
              </div>
            </div>
          )}

          {task && tab === 'documents' && (
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Upload Attachment (SVG/HTML refused per BR-40)
                </label>
                <input
                  type="file"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const form = new FormData();
                    form.append('file', file);
                    const res = await fetch(`/api/tasks/${taskId}/files`, {
                      method: 'POST',
                      credentials: 'include',
                      body: form,
                    });
                    if (!res.ok) {
                      const body = await res.json().catch(() => ({}));
                      setError(body.message || 'Upload failed');
                    } else {
                      setError(null);
                      qc.invalidateQueries({ queryKey: ['task-files', taskId] });
                    }
                    e.target.value = '';
                  }}
                  className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-[#1d153d] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                />
              </div>

              <div className="divide-y divide-slate-100">
                {files.map((f: any) => (
                  <div key={f.id} className="flex items-center justify-between py-2.5 text-sm">
                    <a
                      href={`/api/files/${f.id}/download`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[#1d153d] hover:underline"
                    >
                      {f.originalName}
                    </a>
                    <button
                      onClick={async () => {
                        if (confirmDeleteFileId !== f.id) {
                          setConfirmDeleteFileId(f.id);
                          return;
                        }
                        await apiFetch(`/tasks/${taskId}/files/${f.id}`, {
                          method: 'DELETE',
                        });
                        setConfirmDeleteFileId(null);
                        qc.invalidateQueries({ queryKey: ['task-files', taskId] });
                      }}
                      className="rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      {confirmDeleteFileId === f.id ? 'Remove?' : 'Delete'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {task && tab === 'reports' && (
            <div className="space-y-5">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch(`/tasks/${taskId}/reports`, {
                      method: 'POST',
                      body: JSON.stringify({
                        title: reportTitle,
                        link: reportLink || null,
                        summary: reportSummary || null,
                      }),
                    });
                    setReportTitle('');
                    setReportLink('');
                    setReportSummary('');
                    setError(null);
                    invalidate();
                  } catch (err) {
                    setError(err instanceof ApiError ? err.message : 'Submit failed');
                  }
                }}
                className="space-y-3 rounded-xl bg-slate-50 p-4"
              >
                <div className="text-xs font-bold uppercase text-slate-600">
                  Submit Completion Report (BR-18..21)
                </div>
                <input
                  required
                  value={reportTitle}
                  onChange={(e) => setReportTitle(e.target.value)}
                  placeholder="Report title *"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
                <input
                  value={reportLink}
                  onChange={(e) => setReportLink(e.target.value)}
                  placeholder="Evidence link (optional, e.g. drive.google.com/...)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
                <textarea
                  rows={2}
                  value={reportSummary}
                  onChange={(e) => setReportSummary(e.target.value)}
                  placeholder="Written summary (optional if link/file provided)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Submit for Review
                </button>
              </form>

              <div className="space-y-3">
                {task.deliverables.map((r: any) => (
                  <div key={r.id} className="rounded-xl border border-slate-200 p-4 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{r.title}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          r.status === 'APPROVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.status === 'REJECTED'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                    {r.link && (
                      <a
                        href={r.link}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block text-xs text-blue-600 hover:underline"
                      >
                        {r.link}
                      </a>
                    )}
                    {r.summary && <p className="mt-1 text-xs text-slate-600">{r.summary}</p>}
                    {r.reviewNote && (
                      <p className="mt-1 text-xs font-medium text-red-600">
                        Review note: {r.reviewNote}
                      </p>
                    )}

                    {r.status === 'PENDING' &&
                      (task.myRole === 'PROJECT_MANAGER' || task.myRole === 'TEAM_LEAD') && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                          <button
                            onClick={async () => {
                              try {
                                await apiFetch(`/reports/${r.id}/approve`, { method: 'POST' });
                                setError(null);
                                invalidate();
                              } catch (err) {
                                setError(err instanceof ApiError ? err.message : 'Failed');
                              }
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white"
                          >
                            Approve & Close Task
                          </button>
                          <input
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            placeholder="Rejection reason..."
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                          />
                          <button
                            onClick={async () => {
                              try {
                                await apiFetch(`/reports/${r.id}/reject`, {
                                  method: 'POST',
                                  body: JSON.stringify({ reviewNote: rejectNote }),
                                });
                                setRejectNote('');
                                setError(null);
                                invalidate();
                              } catch (err) {
                                setError(err instanceof ApiError ? err.message : 'Failed');
                              }
                            }}
                            className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {task && tab === 'dependencies' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (depTaskId) addDepMutation.mutate();
                }}
                className="flex flex-wrap gap-2 rounded-xl bg-slate-50 p-3"
              >
                <select
                  value={depTaskId}
                  onChange={(e) => setDepTaskId(e.target.value)}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">Depends on task...</option>
                  {projectTasks
                    .filter((t) => t.id !== taskId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} — {t.title}
                      </option>
                    ))}
                </select>
                <select
                  value={depType}
                  onChange={(e) => setDepType(e.target.value as any)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="FS">FS</option>
                  <option value="SS">SS</option>
                  <option value="FF">FF</option>
                  <option value="SF">SF</option>
                </select>
                <input
                  type="number"
                  value={depLag}
                  onChange={(e) => setDepLag(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  placeholder="Lag"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#1d153d] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Link
                </button>
              </form>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase text-slate-500">
                  Predecessors
                </h3>
                {(deps?.predecessors ?? []).map((d: any) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  >
                    <span>
                      <strong className="font-mono">{d.dependsOnTask.code}</strong>{' '}
                      {d.dependsOnTask.title} ({d.type}, lag {d.lagDays}d)
                    </span>
                    <button
                      onClick={async () => {
                        try {
                          await apiFetch(`/dependencies/${d.id}`, { method: 'DELETE' });
                          setError(null);
                          qc.invalidateQueries({ queryKey: ['task-deps', taskId] });
                        } catch (err) {
                          setError(err instanceof ApiError ? err.message : 'Remove failed');
                        }
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {task && tab === 'history' && (
            <div className="space-y-2">
              {task.history.map((h: any) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between border-b border-slate-100 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-800">
                      {h.user?.name ?? 'System'}
                    </span>{' '}
                    <span className="text-slate-600">{h.event}</span>
                    {h.newValue && (
                      <span className="ml-1 text-slate-500">→ {h.newValue}</span>
                    )}
                  </div>
                  <span className="text-slate-400">
                    {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
