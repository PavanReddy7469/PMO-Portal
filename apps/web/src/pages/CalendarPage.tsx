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

  const { data: tasks = [] } = useQuery({
    queryKey: ['calendar-tasks'],
    queryFn: () => apiFetch<any[]>('/calendar'),
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startDay = new Date(year, month, 1).getDay();

  const cells: Array<number | null> = [
    ...Array(startDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const monthLabel = cursor.toLocaleString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
        <h2 className="text-base font-bold text-[#1d153d]">{monthLabel}</h2>
        <div className="flex gap-1">
          <button
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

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
          const dayTasks = dateStr
            ? tasks.filter(
                (t) => t.dueDate && t.dueDate.slice(0, 10) === dateStr,
              )
            : [];

          return (
            <div
              key={idx}
              className="min-h-[96px] border-b border-r border-slate-100 p-1.5"
            >
              {day && (
                <div className="mb-1 text-xs font-semibold text-slate-500">
                  {day}
                </div>
              )}
              <div className="space-y-1">
                {dayTasks.map((t) => (
                  <Link
                    key={t.id}
                    to={`/projects/${t.projectId}?task=${t.id}`}
                    className="block truncate rounded bg-[#1d153d] px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-[#2b2057]"
                  >
                    {t.code} {t.title}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
