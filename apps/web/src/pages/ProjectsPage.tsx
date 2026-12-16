import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Users, Archive, RotateCcw, X, Pencil } from 'lucide-react';
import { apiFetch, AuthUser, ApiError } from '../lib/api';

interface ProjectItem {
  id: number;
  name: string;
  code: string;
  projectType: 'MC' | 'FW' | 'HI' | 'GP';
  isActive: boolean;
  owner: { id: number; displayName: string } | null;
  myRole: string | null;
  openTasks: number;
  totalTasks: number;
  memberCount: number;
}

interface MemberItem {
  userId: number;
  role: string;
  displayName: string;
  email: string;
  isActive: boolean;
}

interface PeopleUser {
  id: number;
  displayName: string;
  isActive: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  PROJECT_MANAGER: 'Project Manager',
  TEAM_LEAD: 'Team Lead',
  ENGINEER: 'Engineer',
  PROJECT_MEMBER: 'Project Member',
  VIEWER: 'Viewer',
};

function roleChipClass(role: string): string {
  if (role === 'PROJECT_MANAGER' || role === 'TEAM_LEAD') {
    return 'bg-amber-100 text-amber-900 border-amber-300';
  }
  if (role === 'ENGINEER') {
    return 'bg-blue-100 text-blue-900 border-blue-300';
  }
  return 'bg-slate-100 text-slate-700 border-slate-300';
}

export const ProjectsPage: React.FC<{ user: AuthUser }> = ({ user }) => {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [showCreate, setShowCreate] = useState(false);
  const [membersProjectId, setMembersProjectId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Create form state
  const [name, setName] = useState('');
  const [projectType, setProjectType] = useState<'MC' | 'FW' | 'HI' | 'GP'>('MC');
  const [code, setCode] = useState('');
  const [templateKey, setTemplateKey] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!showCreate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCreate(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCreate]);

  const { data: projects = [], isLoading } = useQuery({
    queryKey: ['projects', filter],
    queryFn: () => apiFetch<ProjectItem[]>(`/projects?filter=${filter}`),
  });

  const createMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      projectType: 'MC' | 'FW' | 'HI' | 'GP';
      code?: string;
      templateKey?: string;
    }) =>
      apiFetch<ProjectItem>('/projects', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      setShowCreate(false);
      setName('');
      setCode('');
      setTemplateKey('');
      setCreateError(null);
      // SRS 6.3: Members panel opens straight away on project creation
      setMembersProjectId(created.id);
    },
    onError: (err) => {
      setCreateError(err instanceof ApiError ? err.message : 'Failed to create project');
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      apiFetch(`/projects/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['projects'] }),
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: number; name: string }) =>
      apiFetch(`/projects/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => {
      setRenamingId(null);
      qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {(['active', 'archived', 'all'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition ${
                filter === tab
                  ? 'bg-[#1d153d] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab} Projects
            </button>
          ))}
        </div>

        {user.appRole !== 'USER' && (
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1d153d] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b2057]"
          >
            <Plus className="h-4 w-4 text-[#ffbf01]" />
            New Project
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading projects...
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No projects found in this view.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          {/* Mobile stacked cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {projects.map((p) => (
              <div key={`mob-${p.id}`} className="space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-[#1d153d]">
                    {p.code} · {p.projectType}
                  </span>
                  {p.myRole && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${roleChipClass(
                        p.myRole,
                      )}`}
                    >
                      {ROLE_LABELS[p.myRole] ?? p.myRole}
                    </span>
                  )}
                </div>
                <Link
                  to={`/projects/${p.id}`}
                  className="block text-base font-bold text-[#1d153d] hover:underline"
                >
                  {p.name}
                </Link>
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {p.openTasks} open / {p.totalTasks} total
                  </span>
                  <button
                    onClick={() => setMembersProjectId(p.id)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 font-medium text-slate-700"
                  >
                    <Users className="h-3.5 w-3.5" />
                    {p.memberCount}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Project Name</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">My Role</th>
                <th className="px-4 py-3">Tasks</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {projects.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono text-xs font-bold text-[#1d153d]">
                    {p.code}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {renamingId === p.id ? (
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && renameValue.trim()) {
                            renameMutation.mutate({ id: p.id, name: renameValue.trim() });
                          } else if (e.key === 'Escape') {
                            setRenamingId(null);
                          }
                        }}
                        onBlur={() => setRenamingId(null)}
                        className="rounded border border-[#1d153d] px-2 py-0.5 text-sm"
                      />
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <Link
                          to={`/projects/${p.id}`}
                          className="text-[#1d153d] hover:underline"
                        >
                          {p.name}
                        </Link>
                        {(user.appRole === 'ADMINISTRATOR' ||
                          p.myRole === 'PROJECT_MANAGER') && (
                          <button
                            onClick={() => {
                              setRenamingId(p.id);
                              setRenameValue(p.name);
                            }}
                            title="Inline rename (Enter to save)"
                            className="text-slate-400 hover:text-[#1d153d]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </span>
                    )}
                    {!p.isActive && (
                      <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Archived
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{p.projectType}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {p.owner?.displayName ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    {p.myRole ? (
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${roleChipClass(
                          p.myRole,
                        )}`}
                      >
                        {ROLE_LABELS[p.myRole] ?? p.myRole}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {p.openTasks} open / {p.totalTasks} total
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        onClick={() => setMembersProjectId(p.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Users className="h-3.5 w-3.5" />
                        {p.memberCount}
                      </button>
                      {(user.appRole === 'ADMINISTRATOR' ||
                        p.myRole === 'PROJECT_MANAGER') && (
                        <button
                          onClick={() =>
                            toggleActiveMutation.mutate({
                              id: p.id,
                              isActive: !p.isActive,
                            })
                          }
                          title={p.isActive ? 'Archive project' : 'Reactivate project'}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {p.isActive ? (
                            <Archive className="h-3.5 w-3.5" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Create Project Modal */}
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
              <h2 className="text-lg font-bold text-[#1d153d]">New Project</h2>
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
                createMutation.mutate({
                  name,
                  projectType,
                  ...(code.trim() ? { code: code.trim() } : {}),
                  ...(templateKey ? { templateKey } : {}),
                });
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Project Name *
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="e.g. MultiCopter Beta"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Project Type * (BR-01)
                </label>
                <select
                  value={projectType}
                  onChange={(e) => setProjectType(e.target.value as 'MC' | 'FW' | 'HI' | 'GP')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="MC">MultiCopter (MC)</option>
                  <option value="FW">FixedWing (FW)</option>
                  <option value="HI">HybridAircraft (HI)</option>
                  <option value="GP">General Project (GP)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Project Code (Optional, e.g. {projectType}02)
                </label>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                  placeholder={`Leave blank to auto-assign ${projectType}xx`}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Starter Template (Optional)
                </label>
                <select
                  value={templateKey}
                  onChange={(e) => setTemplateKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Blank Project</option>
                  <option value="UAV_FLIGHT">UAV Flight Test Program (2 Milestones, 4 Lists)</option>
                  <option value="FIRMWARE_RELEASE">Firmware / Software Release (2 Milestones, 4 Lists)</option>
                  <option value="HARDWARE_SPRINT">Hardware R&amp;D Sprint (2 Milestones, 4 Lists)</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="rounded-lg bg-[#1d153d] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2b2057]"
                >
                  {createMutation.isPending ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Members Panel Modal */}
      {membersProjectId !== null && (
        <MembersModal
          projectId={membersProjectId}
          onClose={() => {
            setMembersProjectId(null);
            qc.invalidateQueries({ queryKey: ['projects'] });
          }}
        />
      )}
    </div>
  );
};

const MembersModal: React.FC<{ projectId: number; onClose: () => void }> = ({
  projectId,
  onClose,
}) => {
  const qc = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [selectedRole, setSelectedRole] = useState<string>('ENGINEER');
  const [error, setError] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['project-members', projectId],
    queryFn: () =>
      apiFetch<{ canManage: boolean; members: MemberItem[] }>(
        `/projects/${projectId}/members`,
      ),
  });

  const { data: allUsers = [] } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<PeopleUser[]>('/users'),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/projects/${projectId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          userId: Number(selectedUserId),
          role: selectedRole,
        }),
      }),
    onSuccess: () => {
      setError(null);
      setSelectedUserId('');
      qc.invalidateQueries({ queryKey: ['project-members', projectId] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: string }) =>
      apiFetch(`/projects/${projectId}/members/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ['project-members', projectId] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const removeMutation = useMutation({
    mutationFn: (userId: number) =>
      apiFetch(`/projects/${projectId}/members/${userId}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ['project-members', projectId] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const existingIds = new Set((data?.members ?? []).map((m) => m.userId));
  const availableUsers = allUsers.filter(
    (u) => u.isActive && !existingIds.has(u.id),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#1d153d]">Project Members</h2>
          <button onClick={onClose}>
            <X className="h-5 w-5 text-slate-400" />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {data?.canManage && (
          <div className="mb-4 flex flex-wrap gap-2 rounded-xl bg-slate-50 p-3">
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">Select person to add...</option>
              {availableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>

            <select
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {Object.entries(ROLE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <button
              disabled={!selectedUserId || addMutation.isPending}
              onClick={() => addMutation.mutate()}
              className="rounded-lg bg-[#1d153d] px-3.5 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              Add
            </button>
          </div>
        )}

        <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
          {(data?.members ?? []).map((m) => (
            <div key={m.userId} className="flex items-center justify-between py-2.5">
              <div>
                <div className="text-sm font-medium text-slate-900">
                  {m.displayName}
                </div>
                <div className="text-xs text-slate-500">{m.email}</div>
              </div>

              <div className="flex items-center gap-2">
                {data?.canManage ? (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) =>
                        roleMutation.mutate({
                          userId: m.userId,
                          role: e.target.value,
                        })
                      }
                      className="rounded-md border border-slate-200 px-2 py-1 text-xs"
                    >
                      {Object.entries(ROLE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => removeMutation.mutate(m.userId)}
                      className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                    >
                      Remove
                    </button>
                  </>
                ) : (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${roleChipClass(
                      m.role,
                    )}`}
                  >
                    {ROLE_LABELS[m.role] ?? m.role}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
