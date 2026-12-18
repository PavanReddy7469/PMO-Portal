import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

interface PersonRow {
  id: number;
  displayName: string;
  email: string | null;
  appRole: string | null;
  isActive: boolean | null;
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
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Application Roles (Portal-Wide)
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              role: 'Administrator',
              badge: 'bg-indigo-100 text-[#1d153d] border-indigo-300',
              desc: 'Full system access — manages users, password resets, API tokens, audit logs, and has full control across all projects.',
            },
            {
              role: 'Manager',
              badge: 'bg-amber-100 text-amber-900 border-amber-300',
              desc: 'Can create new projects and lead or manage projects they are assigned to.',
            },
            {
              role: 'User',
              badge: 'bg-slate-100 text-slate-700 border-slate-300',
              desc: 'Standard team account — accesses assigned or shared projects according to their per-project role.',
            },
          ].map((item) => (
            <div
              key={item.role}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <span
                className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${item.badge}`}
              >
                {item.role}
              </span>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Project Roles (Per-Project)
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            role: 'Project Manager',
            badge: 'bg-amber-100 text-amber-900 border-amber-300',
            desc: 'Creates tasks, milestones & task lists; approves completion reports & timesheets; manages project settings.',
          },
          {
            role: 'Team Lead',
            badge: 'bg-amber-100 text-amber-900 border-amber-300',
            desc: 'Creates & assigns tasks, manages schedules & dependencies, reviews deliverables.',
          },
          {
            role: 'Engineer',
            badge: 'bg-blue-100 text-blue-900 border-blue-300',
            desc: 'Updates assigned task progress & subtasks, submits completion reports, logs timesheets.',
          },
          {
            role: 'Viewer',
            badge: 'bg-slate-100 text-slate-700 border-slate-300',
            desc: 'Read-only access to project boards, lists, Gantt timelines, and dashboards.',
          },
        ].map((item) => (
          <div
            key={item.role}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <span
              className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${item.badge}`}
            >
              {item.role}
            </span>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              {item.desc}
            </p>
          </div>
        ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Application Role</th>
              <th className="px-4 py-3">Projects &amp; Roles</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {people.map((person) => (
              <tr key={person.id}>
                <td className="px-4 py-3 font-semibold text-slate-900">
                  {person.displayName}
                  {person.isActive === false && (
                    <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-700">
                      Inactive
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-600">{person.email || '—'}</td>
                <td className="px-4 py-3 text-xs font-semibold capitalize text-[#1d153d]">
                  {person.appRole ? person.appRole.toLowerCase() : '—'}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {person.projects.length === 0 ? (
                      <span className="text-xs text-slate-400">No shared projects</span>
                    ) : (
                      person.projects.map((p) => (
                        <Link
                          key={p.projectId}
                          to={`/projects/${p.projectId}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium hover:opacity-85 ${chipStyle(
                            p.role,
                          )}`}
                        >
                          <span className="font-mono font-bold">{p.code}</span>
                          <span className="capitalize">
                            · {p.role.replace(/_/g, ' ').toLowerCase()}
                          </span>
                        </Link>
                      ))
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
