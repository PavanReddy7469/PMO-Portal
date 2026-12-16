import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '../lib/api';

export const CalendarPage: React.FC = () => {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ['calendar-tasks'],
    queryFn: () => apiFetch<any[]>('/calendar'),
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startDay = new Date(year, month, 1).getDay();
  const todayStr = new Date().toISOString().slice(0, 10);

  const cells: Array<number | null> = [
    ...Array(startDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const monthLabel = cursor.toLocaleString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  const pillClass = (status: string) => {
    if (status === 'DONE') return 'bg-emerald-600 text-white hover:bg-emerald-700';
    if (status === 'IN_REVIEW') return 'bg-amber-500 text-white hover:bg-amber-600';
    if (status === 'WORK_IN_PROGRESS') return 'bg-blue-600 text-white hover:bg-blue-700';
    return 'bg-[#1d153d] text-white hover:bg-[#2b2057]';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-bold text-[#1d153d]">{monthLabel}</h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
            {tasks.length} scheduled
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const d = new Date();
              setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
            }}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading calendar tasks...
        </div>
      ) : (
        <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div
              key={d}
              className="border-b border-r border-slate-200 bg-slate-50 px-2 py-2 text-center text-xs font-bold text-slate-500"
            >
              {d}
            </div>
          ))}
          {cells.map((day, idx) => {
            const dateStr = day
              ? `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
              : null;
            const isToday = dateStr === todayStr;
            const dayTasks = dateStr
              ? tasks.filter((t) => {
                  const target = t.dueDate ?? t.startDate;
                  return target && target.slice(0, 10) === dateStr;
                })
              : [];

            return (
              <div
                key={idx}
                className={`min-h-[96px] border-b border-r border-slate-100 p-1.5 ${
                  isToday ? 'bg-amber-50/40' : ''
                }`}
              >
                {day && (
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold ${
                        isToday
                          ? 'bg-[#1d153d] text-[#ffbf01]'
                          : 'text-slate-500'
                      }`}
                    >
                      {day}
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  {dayTasks.map((t) => (
                    <Link
                      key={t.id}
                      to={`/projects/${t.projectId}?task=${t.id}`}
                      title={`${t.code} · ${t.title} (${t.status.replace(/_/g, ' ')})`}
                      className={`block truncate rounded px-1.5 py-0.5 text-[11px] font-medium ${pillClass(
                        t.status,
                      )}`}
                    >
                      {t.code} {t.title}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
