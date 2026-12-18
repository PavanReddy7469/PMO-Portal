import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiError } from '../lib/api';

export const SettingsPage: React.FC = () => {
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [appRole, setAppRole] = useState<'USER' | 'MANAGER' | 'ADMINISTRATOR'>('USER');
  const [tokenName, setTokenName] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [editUserId, setEditUserId] = useState<number | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserEmpId, setEditUserEmpId] = useState('');
  const [editUserRole, setEditUserRole] = useState<'USER' | 'MANAGER' | 'ADMINISTRATOR'>('USER');

  const { data: authMe } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ id: number }>('/auth/me'),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<any[]>('/users'),
  });

  const { data: tokens = [] } = useQuery({
    queryKey: ['api-tokens'],
    queryFn: () => apiFetch<any[]>('/auth/tokens'),
  });

  const { data: logs = [] } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<any[]>('/audit-logs'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      apiFetch('/users', {
        method: 'POST',
        body: JSON.stringify({
          username,
          email,
          name,
          employeeId: employeeId || null,
          password,
          appRole,
        }),
      }),
    onSuccess: () => {
      setUsername('');
      setEmail('');
      setName('');
      setEmployeeId('');
      setPassword('');
      setError(null);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Failed'),
  });

  const createTokenMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ token: string }>('/auth/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: tokenName }),
      }),
    onSuccess: (res) => {
      setNewToken(res.token);
      setTokenName('');
      qc.invalidateQueries({ queryKey: ['api-tokens'] });
    },
  });

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Create User (BR-35) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[#1d153d]">
          Create User (Forces password change on first login)
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createUserMutation.mutate();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username *"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email *"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full Name *"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            placeholder="Employee ID (e.g. SB008)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Initial Password (min 8 chars) *"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={appRole}
            onChange={(e) => setAppRole(e.target.value as any)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="USER">User</option>
            <option value="MANAGER">Manager</option>
            <option value="ADMINISTRATOR">Administrator</option>
          </select>
          <div className="sm:col-span-3">
            <button
              type="submit"
              className="rounded-lg bg-[#1d153d] px-4 py-2 text-sm font-semibold text-white"
            >
              Create Account
            </button>
          </div>
        </form>
      </div>

      {/* User Management: Edit, Activate/Deactivate, Reset Password */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[#1d153d]">
          Manage Users
        </h2>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">User</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <React.Fragment key={u.id}>
                  <tr>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {u.displayName}
                      <div className="text-xs text-slate-400">{u.email}</div>
                    </td>
                    <td className="px-3 py-2 text-xs font-semibold capitalize text-[#1d153d]">
                      {u.appRole.toLowerCase()}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {u.isActive ? (
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800">Active</span>
                      ) : (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">Inactive</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-2">
                        <button
                          onClick={() => {
                            setEditUserId(editUserId === u.id ? null : u.id);
                            setEditUserName(u.name);
                            setEditUserEmpId(u.employeeId || '');
                            setEditUserRole(u.appRole);
                          }}
                          className="rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => setResetUserId(resetUserId === u.id ? null : u.id)}
                          className="rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
                        >
                          Reset Password
                        </button>
                        {authMe?.id !== u.id && (
                          <button
                            onClick={async () => {
                              await apiFetch(`/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: !u.isActive }),
                              });
                              qc.invalidateQueries({ queryKey: ['users'] });
                            }}
                            className="rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
                          >
                            {u.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {editUserId === u.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={4} className="px-3 py-2">
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            await apiFetch(`/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({
                                name: editUserName,
                                employeeId: editUserEmpId || null,
                                appRole: editUserRole,
                              }),
                            });
                            setEditUserId(null);
                            qc.invalidateQueries({ queryKey: ['users'] });
                          }}
                          className="flex flex-wrap gap-2"
                        >
                          <input
                            value={editUserName}
                            onChange={(e) => setEditUserName(e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            placeholder="Name"
                          />
                          <input
                            value={editUserEmpId}
                            onChange={(e) => setEditUserEmpId(e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            placeholder="Emp ID"
                          />
                          <select
                            value={editUserRole}
                            onChange={(e) => setEditUserRole(e.target.value as any)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="USER">User</option>
                            <option value="MANAGER">Manager</option>
                            <option value="ADMINISTRATOR">Administrator</option>
                          </select>
                          <button type="submit" className="rounded bg-[#1d153d] px-3 py-1 text-xs font-semibold text-white">
                            Save
                          </button>
                        </form>
                      </td>
                    </tr>
                  )}
                  {resetUserId === u.id && (
                    <tr className="bg-amber-50">
                      <td colSpan={4} className="px-3 py-2">
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            await apiFetch(`/users/${u.id}/reset-password`, {
                              method: 'POST',
                              body: JSON.stringify({ newPassword: resetPw }),
                            });
                            setResetUserId(null);
                            setResetPw('');
                            qc.invalidateQueries({ queryKey: ['users'] });
                          }}
                          className="flex gap-2"
                        >
                          <input
                            type="password"
                            required
                            minLength={8}
                            value={resetPw}
                            onChange={(e) => setResetPw(e.target.value)}
                            placeholder="New temporary password (min 8 chars) — forces BR-35 change"
                            className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                          />
                          <button type="submit" className="rounded bg-[#1d153d] px-3 py-1 text-xs font-semibold text-white">
                            Confirm Reset
                          </button>
                        </form>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* API Tokens */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[#1d153d]">
          API Tokens (Scripts & Automation)
        </h2>
        {newToken && (
          <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            Copy this token now — it will not be shown again:{' '}
            <code className="font-mono font-bold">{newToken}</code>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (tokenName.trim()) createTokenMutation.mutate();
          }}
          className="mb-4 flex gap-2"
        >
          <input
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Token name (e.g. CI Script)"
            className="h-9 flex-1 rounded-lg border border-slate-300 px-3 text-xs"
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-[#1d153d] px-4 text-xs font-semibold text-white hover:bg-[#2b2057]"
          >
            Generate Token
          </button>
        </form>
        <div className="divide-y divide-slate-100 text-sm">
          {tokens.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500">
              No API tokens created yet.
            </div>
          ) : (
            tokens.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-2">
                <span className="font-medium">{t.name}</span>
                <button
                  onClick={async () => {
                    await apiFetch(`/auth/tokens/${t.id}`, { method: 'DELETE' });
                    qc.invalidateQueries({ queryKey: ['api-tokens'] });
                  }}
                  className="text-xs text-red-600 hover:underline"
                >
                  Revoke
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Audit Log */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[#1d153d]">
          Audit Log (Recent 100 Actions)
        </h2>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
          {logs.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500">
              No audit log entries yet.
            </div>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-semibold text-[#1d153d]">{l.action}</span>{' '}
                  <span className="text-slate-600">
                    by {l.actor?.name ?? 'System'} on {l.entityType} #{l.entityId}
                  </span>
                </div>
                <span className="text-slate-400">
                  {new Date(l.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
