import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

interface PersonRow {
  id: number;
  displayName: string;
  email: string;
  appRole: string;
  isActive: boolean;
  projects: Array<{
    projectId: number;
    code: string;
    name: string;
    role: string;
  }>;
}

function chipStyle(role: string): string {
  if (role === 'PROJECT_MANAGER' || role === 'TEAM_LEAD') {
    return 'bg-amber-100 text-amber-900 border-amber-300';
  }
  if (role === 'ENGINEER') {
    return 'bg-blue-100 text-blue-900 border-blue-300';
  }
  return 'bg-slate-100 text-slate-700 border-slate-300';
}

export const PeoplePage: React.FC = () => {
  const { data: people = [], isLoading } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<PersonRow[]>('/users'),
  });

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading people & roles...
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-4 py-3">Person</th>
            <th className="px-4 py-3">Email</th>
            <th className="px-4 py-3">Application Role</th>
            <th className="px-4 py-3">Projects & Roles</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {people.map((person) => (
            <tr key={person.id}>
              <td className="px-4 py-3 font-semibold text-slate-900">
                {person.displayName}
                {!person.isActive && (
                  <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-700">
                    Inactive
                  </span>
                )}
              </td>
              <td className="px-4 py-3 text-slate-600">{person.email}</td>
              <td className="px-4 py-3 text-xs font-semibold text-[#1d153d]">
                {person.appRole}
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap gap-1.5">
                  {person.projects.length === 0 ? (
                    <span className="text-xs text-slate-400">No shared projects</span>
                  ) : (
                    person.projects.map((p) => (
                      <span
                        key={p.projectId}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${chipStyle(
                          p.role,
                        )}`}
                      >
                        <span className="font-mono font-bold">{p.code}</span>
                        <span>· {p.role.replace('_', ' ')}</span>
                      </span>
                    ))
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
