import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Minus, Plus, Maximize2, FolderKanban } from 'lucide-react';

type GanttScale = 'Days' | 'Weeks' | 'Months' | 'Quarters' | 'Years';

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_PX_PER_DAY: Record<GanttScale, number> = {
  Days: 42,
  Weeks: 26,
  Months: 22,
  Quarters: 4.5,
  Years: 2.2,
};

function toUtcMs(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function formatIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function getMondayMs(ms: number): number {
  const d = new Date(ms);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff);
}

function getIsoWeekNumber(ms: number): number {
  const d = new Date(ms);
  const target = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}

interface DragState {
  taskId: number;
  mode: 'move' | 'resize-left' | 'resize-right';
  startX: number;
  origStartMs: number;
  origEndMs: number;
  deltaDays: number;
}

export const ProjectGantt: React.FC<{
  tasks: any[];
  onSelectTask: (id: number) => void;
  onRescheduleTask?: (
    taskId: number,
    startDate: string,
    dueDate: string,
  ) => Promise<void> | void;
}> = ({ tasks, onSelectTask, onRescheduleTask }) => {
  const [scale, setScale] = useState<GanttScale>('Quarters');
  const [zoomFactor, setZoomFactor] = useState(1);
  const [fitWidthPx, setFitWidthPx] = useState<number | null>(null);
  const [showCriticalPath, setShowCriticalPath] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const criticalTaskIds = useMemo(() => {
    const ids = new Set<number>();
    if (!showCriticalPath || tasks.length === 0) return ids;
    const byId = new Map<number, any>(tasks.map((t) => [t.id, t]));
    let latestTask: any = null;
    let latestEnd = -Infinity;
    for (const t of tasks) {
      const end = toUtcMs(t.dueDate) ?? toUtcMs(t.startDate);
      if (end !== null && end > latestEnd) {
        latestEnd = end;
        latestTask = t;
      }
    }
    const walk = (task: any) => {
      if (!task || ids.has(task.id)) return;
      ids.add(task.id);
      for (const dep of task.dependencies ?? []) {
        const pred = byId.get(dep.dependsOnTaskId);
        if (pred) walk(pred);
      }
    };
    if (latestTask) walk(latestTask);
    return ids;
  }, [showCriticalPath, tasks]);

  const todayMs = useMemo(() => {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }, []);

  const { rangeStartMs, rangeEndMs, estCompletionMs } = useMemo(() => {
    let minMs = todayMs - 21 * DAY_MS;
    let maxMs = todayMs + 45 * DAY_MS;
    let maxDue = 0;

    for (const t of tasks) {
      const s = toUtcMs(t.startDate);
      const e = toUtcMs(t.dueDate);
      if (s && s < minMs) minMs = s - 7 * DAY_MS;
      if (e && e > maxMs) maxMs = e + 14 * DAY_MS;
      if (e && e > maxDue) maxDue = e;
    }

    const dStart = new Date(minMs);
    const alignedStart =
      scale === 'Years'
        ? Date.UTC(dStart.getUTCFullYear(), 0, 1)
        : Date.UTC(dStart.getUTCFullYear(), dStart.getUTCMonth(), 1);
    const dEnd = new Date(maxMs);
    const alignedEnd =
      scale === 'Years'
        ? Date.UTC(dEnd.getUTCFullYear() + 1, 0, 1)
        : Date.UTC(dEnd.getUTCFullYear(), dEnd.getUTCMonth() + 1, 1);

    return {
      rangeStartMs: alignedStart,
      rangeEndMs: alignedEnd,
      estCompletionMs: maxDue > 0 ? maxDue : null,
    };
  }, [tasks, todayMs, scale]);

  const totalDays = Math.max(
    30,
    Math.round((rangeEndMs - rangeStartMs) / DAY_MS),
  );
  const pxPerDay = fitWidthPx
    ? Math.max(1.2, fitWidthPx / totalDays)
    : DEFAULT_PX_PER_DAY[scale] * zoomFactor;
  const timelineWidth = Math.max(700, Math.round(totalDays * pxPerDay));

  // Build scale-accurate 2-tier headers + weekend columns
  const { topHeaders, bottomHeaders, weekendBands } = useMemo(() => {
    const tops: Array<{ label: string; leftPx: number; widthPx: number }> = [];
    const bottoms: Array<{
      label: string;
      leftPx: number;
      widthPx: number;
      isWeekend?: boolean;
    }> = [];
    const weekends: Array<{ leftPx: number; widthPx: number }> = [];

    if (scale === 'Days' || scale === 'Weeks' || scale === 'Months') {
      // Day-level bottom cells
      for (let d = rangeStartMs; d < rangeEndMs; d += DAY_MS) {
        const dt = new Date(d);
        const dayOfWeek = dt.getUTCDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
        const leftPx = ((d - rangeStartMs) / DAY_MS) * pxPerDay;
        const widthPx = pxPerDay;

        if (isWeekend) {
          weekends.push({ leftPx, widthPx });
        }

        const dayCode = dt
          .toLocaleString('en-US', { weekday: 'short', timeZone: 'UTC' })
          .slice(0, 2)
          .toUpperCase();
        const label =
          scale === 'Months'
            ? String(dt.getUTCDate())
            : `${dayCode} ${dt.getUTCDate()}`;

        bottoms.push({ label, leftPx, widthPx, isWeekend });

        // Top tier
        let topLabel = '';
        if (scale === 'Months') {
          topLabel = `${dt
            .toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
            .toUpperCase()} ${dt.getUTCFullYear()}`;
        } else {
          const monMs = getMondayMs(d);
          const sunMs = monMs + 6 * DAY_MS;
          const monD = new Date(monMs);
          const sunD = new Date(sunMs);
          const wk = getIsoWeekNumber(monMs);
          const m1 = monD
            .toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
            .toUpperCase();
          const m2 = sunD
            .toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
            .toUpperCase();
          topLabel = `W${wk} · ${monD.getUTCDate()} ${m1} – ${sunD.getUTCDate()} ${m2}, ${sunD.getUTCFullYear()}`;
        }

        const lastTop = tops[tops.length - 1];
        if (lastTop && lastTop.label === topLabel) {
          lastTop.widthPx += widthPx;
        } else {
          tops.push({ label: topLabel, leftPx, widthPx });
        }
      }
    } else if (scale === 'Quarters') {
      let cur = rangeStartMs;
      while (cur < rangeEndMs) {
        const d = new Date(cur);
        const nextMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
        const clamped = Math.min(nextMonth, rangeEndMs);
        const leftPx = ((cur - rangeStartMs) / DAY_MS) * pxPerDay;
        const widthPx = ((clamped - cur) / DAY_MS) * pxPerDay;

        bottoms.push({
          label: d
            .toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
            .toUpperCase(),
          leftPx,
          widthPx,
        });

        const q = Math.floor(d.getUTCMonth() / 3) + 1;
        const topLabel = `Q${q} '${d.getUTCFullYear()}`;
        const lastTop = tops[tops.length - 1];
        if (lastTop && lastTop.label === topLabel) {
          lastTop.widthPx += widthPx;
        } else {
          tops.push({ label: topLabel, leftPx, widthPx });
        }
        cur = nextMonth;
      }
    } else {
      // Years: Top = Year, Bottom = Q1..Q4
      let cur = rangeStartMs;
      while (cur < rangeEndMs) {
        const d = new Date(cur);
        const q = Math.floor(d.getUTCMonth() / 3) + 1;
        const nextQ = Date.UTC(d.getUTCFullYear(), q * 3, 1);
        const clamped = Math.min(nextQ, rangeEndMs);
        const leftPx = ((cur - rangeStartMs) / DAY_MS) * pxPerDay;
        const widthPx = ((clamped - cur) / DAY_MS) * pxPerDay;

        bottoms.push({ label: `Q${q}`, leftPx, widthPx });

        const topLabel = String(d.getUTCFullYear());
        const lastTop = tops[tops.length - 1];
        if (lastTop && lastTop.label === topLabel) {
          lastTop.widthPx += widthPx;
        } else {
          tops.push({ label: topLabel, leftPx, widthPx });
        }
        cur = nextQ;
      }
    }

    return { topHeaders: tops, bottomHeaders: bottoms, weekendBands: weekends };
  }, [rangeStartMs, rangeEndMs, pxPerDay, scale]);

  const todayLeftPx = ((todayMs - rangeStartMs) / DAY_MS) * pxPerDay;
  const estLeftPx = estCompletionMs
    ? ((estCompletionMs - rangeStartMs) / DAY_MS) * pxPerDay
    : null;

  const rowHeight = 52;

  const getEffectiveDates = (t: any) => {
    const s = toUtcMs(t.startDate) ?? toUtcMs(t.dueDate);
    const e = toUtcMs(t.dueDate) ?? toUtcMs(t.startDate);
    if (!s || !e) return null;
    let start = Math.min(s, e);
    let end = Math.max(s, e);

    if (drag && drag.taskId === t.id) {
      const deltaMs = drag.deltaDays * DAY_MS;
      if (drag.mode === 'move') {
        start += deltaMs;
        end += deltaMs;
      } else if (drag.mode === 'resize-left') {
        start = Math.min(end, start + deltaMs);
      } else if (drag.mode === 'resize-right') {
        end = Math.max(start, end + deltaMs);
      }
    }

    return { start, end };
  };

  const barCoords = useMemo(() => {
    const map = new Map<
      number,
      { left: number; right: number; centerY: number; start: number; end: number }
    >();
    tasks.forEach((t, idx) => {
      const dates = getEffectiveDates(t);
      if (!dates) return;
      const left = ((dates.start - rangeStartMs) / DAY_MS) * pxPerDay;
      const right =
        ((dates.end + DAY_MS - rangeStartMs) / DAY_MS) * pxPerDay;
      map.set(t.id, {
        left,
        right: Math.max(left + 24, right),
        centerY: idx * rowHeight + 32,
        start: dates.start,
        end: dates.end,
      });
    });
    return map;
  }, [tasks, rangeStartMs, pxPerDay, drag]);

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const deltaDays = Math.round(dx / pxPerDay);
    if (deltaDays !== drag.deltaDays) {
      setDrag({ ...drag, deltaDays });
    }
  };

  const handlePointerUp = async () => {
    if (!drag) return;
    const currentDrag = drag;
    setDrag(null);

    if (currentDrag.deltaDays === 0) {
      if (currentDrag.mode === 'move') {
        onSelectTask(currentDrag.taskId);
      }
      return;
    }

    const deltaMs = currentDrag.deltaDays * DAY_MS;
    let newStart = currentDrag.origStartMs;
    let newEnd = currentDrag.origEndMs;

    if (currentDrag.mode === 'move') {
      newStart += deltaMs;
      newEnd += deltaMs;
    } else if (currentDrag.mode === 'resize-left') {
      newStart = Math.min(newEnd, newStart + deltaMs);
    } else if (currentDrag.mode === 'resize-right') {
      newEnd = Math.max(newStart, newEnd + deltaMs);
    }

    if (onRescheduleTask) {
      await onRescheduleTask(
        currentDrag.taskId,
        formatIso(newStart),
        formatIso(newEnd),
      );
    }
  };

  return (
    <div
      className="space-y-3 select-none"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {/* Gantt Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Scale:
          </span>
          <select
            value={scale}
            onChange={(e) => {
              setScale(e.target.value as GanttScale);
              setZoomFactor(1);
              setFitWidthPx(null);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-800"
          >
            {(['Days', 'Weeks', 'Months', 'Quarters', 'Years'] as const).map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>

          <div className="flex items-center rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setFitWidthPx(null);
                setZoomFactor((z) => Math.max(0.4, z - 0.25));
              }}
              title="Zoom out"
              className="p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setFitWidthPx(null);
                setZoomFactor((z) => Math.min(2.5, z + 0.25));
              }}
              title="Zoom in"
              className="border-l border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowCriticalPath((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold ${
              showCriticalPath
                ? 'border-rose-500 bg-rose-50 text-rose-700'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Critical Path
          </button>
          <button
            type="button"
            onClick={() => {
              if (scrollContainerRef.current) {
                setFitWidthPx(scrollContainerRef.current.clientWidth - 4);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Maximize2 className="h-3 w-3" />
            Fit to width
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-[#ffbf01]" />
            Today
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-slate-500" />
            Estimated completion
          </span>
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            All projects
          </Link>
        </div>
      </div>

      {/* Gantt Grid */}
      <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {/* Left Frozen Table */}
        <div className="w-72 shrink-0 border-r border-slate-200 bg-white sm:w-80">
          <div className="flex h-12 items-center border-b border-slate-200 bg-slate-50 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span className="w-20">ID</span>
            <span className="flex-1">Task Name</span>
          </div>
          {tasks.map((t) => (
            <div
              key={t.id}
              onClick={() => onSelectTask(t.id)}
              style={{ height: `${rowHeight}px` }}
              className="flex cursor-pointer items-center border-b border-slate-100 px-3 text-xs hover:bg-slate-50"
            >
              <span className="w-20 shrink-0 font-mono font-bold text-[#1d153d]">
                {t.code}
              </span>
              <span className="truncate font-medium text-slate-800">
                {t.title}
              </span>
            </div>
          ))}
        </div>

        {/* Right Scrollable Timeline */}
        <div ref={scrollContainerRef} className="flex-1 overflow-x-auto">
          <div className="relative" style={{ width: `${timelineWidth}px` }}>
            {/* Two-Tier Header */}
            <div className="h-12 border-b border-slate-200 bg-slate-50">
              <div className="relative h-6 border-b border-slate-200">
                {topHeaders.map((h, i) => (
                  <div
                    key={i}
                    style={{ left: `${h.leftPx}px`, width: `${h.widthPx}px` }}
                    className="absolute top-0 flex h-6 items-center overflow-hidden truncate border-r border-slate-200 px-2 text-[11px] font-bold text-[#1d153d]"
                  >
                    {h.label}
                  </div>
                ))}
              </div>
              <div className="relative h-6">
                {bottomHeaders.map((b, i) => (
                  <div
                    key={i}
                    style={{ left: `${b.leftPx}px`, width: `${b.widthPx}px` }}
                    className={`absolute top-0 flex h-6 items-center justify-center overflow-hidden border-r border-slate-200 px-1 text-[10px] font-semibold ${
                      b.isWeekend
                        ? 'bg-slate-200/60 text-slate-500'
                        : 'text-slate-500'
                    }`}
                  >
                    {b.label}
                  </div>
                ))}
              </div>
            </div>

            {/* Body Rows + Vertical Lines + Bars */}
            <div
              className="relative"
              style={{ height: `${Math.max(tasks.length, 1) * rowHeight}px` }}
            >
              {/* Weekend shading */}
              {weekendBands.map((w, i) => (
                <div
                  key={`wk-${i}`}
                  style={{ left: `${w.leftPx}px`, width: `${w.widthPx}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 bg-slate-100/60"
                />
              ))}

              {/* Gridlines */}
              {bottomHeaders.map((m, i) => (
                <div
                  key={i}
                  style={{ left: `${m.leftPx}px`, width: `${m.widthPx}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 border-r border-slate-100"
                />
              ))}

              {/* Today dashed amber line + Today yellow badge */}
              {todayLeftPx >= 0 && todayLeftPx <= timelineWidth && (
                <>
                  <div
                    style={{ left: `${todayLeftPx}px` }}
                    className="pointer-events-none absolute top-0 bottom-0 z-20 border-l-2 border-dashed border-[#ffbf01]"
                  />
                  <span
                    style={{ left: `${todayLeftPx - 18}px` }}
                    className="pointer-events-none absolute top-1 z-20 rounded-full bg-[#ffbf01] px-2 py-0.5 text-[10px] font-bold text-[#1d153d] shadow-xs"
                  >
                    Today
                  </span>
                </>
              )}

              {/* Estimated completion dashed line */}
              {estLeftPx !== null &&
                estLeftPx >= 0 &&
                estLeftPx <= timelineWidth && (
                  <div
                    style={{ left: `${estLeftPx}px` }}
                    title={`Estimated completion: ${formatIso(estCompletionMs!)}`}
                    className="pointer-events-none absolute top-0 bottom-0 z-10 border-l-2 border-dashed border-slate-400"
                  />
                )}

              {/* Dependency Arrows SVG */}
              <svg
                className="pointer-events-none absolute inset-0 z-10"
                width={timelineWidth}
                height={Math.max(tasks.length, 1) * rowHeight}
              >
                <defs>
                  <marker
                    id="gantt-arrow"
                    markerWidth="6"
                    markerHeight="6"
                    refX="5"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L6,3 L0,6 Z" fill="#64748b" />
                  </marker>
                </defs>
                {tasks.flatMap((t) =>
                  (t.dependencies ?? []).map((dep: any) => {
                    const from = barCoords.get(dep.dependsOnTaskId);
                    const to = barCoords.get(t.id);
                    if (!from || !to) return null;
                    const x1 =
                      dep.type === 'SS' || dep.type === 'SF'
                        ? from.left
                        : from.right;
                    const x2 =
                      dep.type === 'FF' || dep.type === 'SF'
                        ? to.right
                        : to.left;
                    const midX = (x1 + x2) / 2;
                    const isCriticalEdge =
                      showCriticalPath &&
                      criticalTaskIds.has(dep.dependsOnTaskId) &&
                      criticalTaskIds.has(t.id);
                    return (
                      <path
                        key={dep.id}
                        d={`M ${x1} ${from.centerY} L ${midX} ${from.centerY} L ${midX} ${to.centerY} L ${x2} ${to.centerY}`}
                        fill="none"
                        stroke={isCriticalEdge ? '#e11d48' : '#64748b'}
                        strokeWidth={isCriticalEdge ? '2' : '1.25'}
                        markerEnd="url(#gantt-arrow)"
                      />
                    );
                  }),
                )}
              </svg>

              {/* Task Rows */}
              {tasks.map((t, idx) => {
                const coords = barCoords.get(t.id);
                const subtasks = t.subtasks ?? [];
                const doneSubs = subtasks.filter(
                  (s: any) => s.status === 'DONE',
                ).length;
                const pct =
                  t.status === 'DONE'
                    ? 100
                    : subtasks.length > 0
                      ? Math.round((doneSubs / subtasks.length) * 100)
                      : 0;

                const isCritical = criticalTaskIds.has(t.id);
                const barColor = isCritical
                  ? 'bg-rose-50 border-rose-500 text-rose-900 ring-1 ring-rose-300'
                  : t.status === 'DONE'
                    ? 'bg-emerald-100 border-emerald-400 text-emerald-900'
                    : t.status === 'WORK_IN_PROGRESS'
                      ? 'bg-blue-100 border-blue-400 text-blue-900'
                      : 'bg-amber-50 border-amber-300 text-slate-800';

                return (
                  <div
                    key={t.id}
                    style={{
                      top: `${idx * rowHeight}px`,
                      height: `${rowHeight}px`,
                    }}
                    className="absolute right-0 left-0 border-b border-slate-100"
                  >
                    {coords ? (
                      <div
                        style={{
                          left: `${coords.left}px`,
                          width: `${Math.max(40, coords.right - coords.left)}px`,
                        }}
                        className="absolute top-1.5 z-20"
                      >
                        <div className="truncate text-[10px] text-slate-500">
                          {formatIso(coords.start)} - {formatIso(coords.end)}
                          {t.assignee ? ` | ${t.assignee.name}` : ''}
                        </div>
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setDrag({
                              taskId: t.id,
                              mode: 'move',
                              startX: e.clientX,
                              origStartMs: coords.start,
                              origEndMs: coords.end,
                              deltaDays: 0,
                            });
                          }}
                          title="Drag horizontally to reschedule, or drag edges to resize (BR-05 & BR-29)"
                          className={`group relative mt-0.5 flex h-6 cursor-grab items-center overflow-hidden rounded border px-2 text-[11px] font-semibold shadow-xs active:cursor-grabbing ${barColor}`}
                        >
                          {/* Left resize handle */}
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setDrag({
                                taskId: t.id,
                                mode: 'resize-left',
                                startX: e.clientX,
                                origStartMs: coords.start,
                                origEndMs: coords.end,
                                deltaDays: 0,
                              });
                            }}
                            className="absolute top-0 bottom-0 left-0 w-1.5 cursor-ew-resize hover:bg-black/15"
                          />
                          <span className="truncate">
                            {pct}% - {t.title}
                          </span>
                          {/* Right resize handle */}
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setDrag({
                                taskId: t.id,
                                mode: 'resize-right',
                                startX: e.clientX,
                                origStartMs: coords.start,
                                origEndMs: coords.end,
                                deltaDays: 0,
                              });
                            }}
                            className="absolute top-0 right-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-black/15"
                          />
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => onSelectTask(t.id)}
                        className="ml-3 mt-4 text-[11px] italic text-slate-400 hover:text-[#1d153d] hover:underline"
                      >
                        No dates set — click to schedule
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
