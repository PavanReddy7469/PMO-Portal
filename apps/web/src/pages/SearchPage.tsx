import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { apiFetch } from '../lib/api';

const STATUS_PILL: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700',
  WORK_IN_PROGRESS: 'bg-blue-100 text-blue-800',
  IN_REVIEW: 'bg-amber-100 text-amber-800',
  DONE: 'bg-emerald-100 text-emerald-800',
};

export const SearchPage: React.FC = () => {
  const [q, setQ] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const { data: results = [], isLoading, isError } = useQuery({
    queryKey: ['global-search', q, startDate, endDate],
    queryFn: () =>
      apiFetch<any[]>(
        `/search?q=${encodeURIComponent(q)}&startDate=${startDate}&endDate=${endDate}`,
      ),
  });

  const hasFilters = Boolean(q.trim() || startDate || endDate);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Search tasks (code, title, description)
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="e.g. GP01-001 or airframe..."
              className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs font-medium focus:border-[#1d153d] focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Due From
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-medium"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            Due To
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-medium"
          />
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setQ('');
              setStartDate('');
              setEndDate('');
            }}
            className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Clear
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Project</th>
              <th className="px-4 py-3">Title</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Due</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Searching...
                </td>
              </tr>
            ) : isError ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-red-600">
                  Unable to load search results. Please try again.
                </td>
              </tr>
            ) : results.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  No matching tasks found.
                </td>
              </tr>
            ) : (
              results.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-bold text-[#1d153d]">
                    <Link to={`/projects/${t.projectId}?task=${t.id}`} className="hover:underline">
                      {t.code}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{t.project.code}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    <Link to={`/projects/${t.projectId}?task=${t.id}`} className="hover:underline">
                      {t.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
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
  );
};
