import React, { useEffect, useState } from 'react';
import { ChevronRight, ChevronDown, Search } from 'lucide-react';

export interface TaskFilters {
  taskName: string;
  statuses: string[];
  taskStates: string[];
  ownerIds: string[];
  taskListIds: string[];
  priorities: number[];
  startFrom: string;
  startTo: string;
  dueFrom: string;
  dueTo: string;
}

export const EMPTY_TASK_FILTERS: TaskFilters = {
  taskName: '',
  statuses: [],
  taskStates: [],
  ownerIds: [],
  taskListIds: [],
  priorities: [],
  startFrom: '',
  startTo: '',
  dueFrom: '',
  dueTo: '',
};

export function countActiveFilters(f: TaskFilters): number {
  let c = 0;
  if (f.taskName.trim()) c += 1;
  if (f.statuses.length > 0) c += 1;
  if (f.taskStates.length > 0) c += 1;
  if (f.ownerIds.length > 0) c += 1;
  if (f.taskListIds.length > 0) c += 1;
  if (f.priorities.length > 0) c += 1;
  if (f.startFrom || f.startTo) c += 1;
  if (f.dueFrom || f.dueTo) c += 1;
  return c;
}

export function filtersToQueryString(f: TaskFilters): string {
  const params = new URLSearchParams();
  if (f.taskName.trim()) params.set('taskName', f.taskName.trim());
  if (f.statuses.length > 0) params.set('statuses', f.statuses.join(','));
  if (f.taskStates.length > 0) params.set('taskStates', f.taskStates.join(','));
  if (f.ownerIds.length > 0) params.set('ownerIds', f.ownerIds.join(','));
  if (f.taskListIds.length > 0) params.set('taskListIds', f.taskListIds.join(','));
  if (f.priorities.length > 0) params.set('priorities', f.priorities.join(','));
  if (f.startFrom) params.set('startFrom', f.startFrom);
  if (f.startTo) params.set('startTo', f.startTo);
  if (f.dueFrom) params.set('dueFrom', f.dueFrom);
  if (f.dueTo) params.set('dueTo', f.dueTo);
  return params.toString();
}

interface FilterDrawerProps {
  open: boolean;
  initialFilters: TaskFilters;
  owners?: Array<{ userId: number; displayName: string }>;
  taskLists?: Array<{ id: number; title: string; milestoneTitle?: string | null }>;
  onApply: (filters: TaskFilters) => void;
  onClose: () => void;
}

const STATUS_OPTIONS = [
  { value: 'OPEN', label: 'Open', dot: 'bg-slate-500' },
  { value: 'WORK_IN_PROGRESS', label: 'Work in Progress', dot: 'bg-blue-600' },
  { value: 'IN_REVIEW', label: 'In Review', dot: 'bg-amber-500' },
  { value: 'DONE', label: 'Done', dot: 'bg-emerald-600' },
];

export const FilterDrawer: React.FC<FilterDrawerProps> = ({
  open,
  initialFilters,
  owners,
  taskLists,
  onApply,
  onClose,
}) => {
  const [draft, setDraft] = useState<TaskFilters>(initialFilters);
  const [fieldSearch, setFieldSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [presetName, setPresetName] = useState('');
  const [savedPresets, setSavedPresets] = useState<
    Array<{ name: string; filters: TaskFilters }>
  >(() => {
    try {
      const raw = localStorage.getItem('superbee_filter_presets');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const persistPresets = (next: Array<{ name: string; filters: TaskFilters }>) => {
    setSavedPresets(next);
    try {
      localStorage.setItem('superbee_filter_presets', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!open) return;
    setDraft(initialFilters);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, initialFilters, onClose]);

  if (!open) return null;

  const toggleSection = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleItem = <T,>(arr: T[], val: T): T[] =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const q = fieldSearch.trim().toLowerCase();
  const showField = (label: string) => !q || label.toLowerCase().includes(q);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Filter tasks"
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/30"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-sm flex-col bg-white shadow-2xl"
      >
        {/* Top Blue/Navy Header */}
        <div className="flex items-center justify-between bg-gradient-to-r from-[#2c5282] to-[#3b82f6] px-5 py-3.5 text-white">
          <span className="text-base font-bold">Filter</span>
          <button
            type="button"
            onClick={() => {
              setDraft(EMPTY_TASK_FILTERS);
              onApply(EMPTY_TASK_FILTERS);
              onClose();
            }}
            className="text-xs font-semibold text-white/90 hover:text-white hover:underline"
          >
            Reset
          </button>
        </div>

        {/* Filter Search & Presets */}
        <div className="space-y-2.5 border-b border-slate-200 px-4 py-3">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={fieldSearch}
              onChange={(e) => setFieldSearch(e.target.value)}
              placeholder="Filter Search"
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-9 pr-3 text-sm focus:border-[#1d153d] focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = { ...EMPTY_TASK_FILTERS, priorities: [0, 1, 2] };
                setDraft(next);
                onApply(next);
                onClose();
              }}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-[#1d153d] hover:text-[#1d153d]"
            >
              High Priority (P0-P2)
            </button>
            <button
              type="button"
              onClick={() => {
                const next = {
                  ...EMPTY_TASK_FILTERS,
                  statuses: ['WORK_IN_PROGRESS', 'IN_REVIEW'],
                };
                setDraft(next);
                onApply(next);
                onClose();
              }}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-[#1d153d] hover:text-[#1d153d]"
            >
              In Progress &amp; Review
            </button>
            {savedPresets.map((p) => (
              <span
                key={p.name}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#1d153d]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setDraft(p.filters);
                    onApply(p.filters);
                    onClose();
                  }}
                  className="hover:underline"
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    persistPresets(savedPresets.filter((x) => x.name !== p.name))
                  }
                  aria-label={`Delete preset ${p.name}`}
                  className="text-slate-400 hover:text-red-600"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          {countActiveFilters(draft) > 0 && (
            <div className="flex gap-1.5">
              <input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Save current filter as..."
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs focus:border-[#1d153d] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const trimmed = presetName.trim();
                  if (!trimmed) return;
                  persistPresets([
                    ...savedPresets.filter((x) => x.name !== trimmed),
                    { name: trimmed, filters: draft },
                  ]);
                  setPresetName('');
                }}
                className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-[#1d153d] hover:bg-slate-200"
              >
                Save
              </button>
            </div>
          )}
        </div>

        {/* Accordion Sections */}
        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto px-4">
          {showField('Task Name') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('taskName')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Task Name
                  {draft.taskName.trim() && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      1
                    </span>
                  )}
                </span>
                {expanded.taskName ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.taskName && (
                <div className="mt-2">
                  <input
                    value={draft.taskName}
                    onChange={(e) =>
                      setDraft({ ...draft, taskName: e.target.value })
                    }
                    placeholder="Contains text or code..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              )}
            </div>
          )}

          {showField('Status') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('status')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Status
                  {draft.statuses.length > 0 && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      {draft.statuses.length}
                    </span>
                  )}
                </span>
                {expanded.status ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.status && (
                <div className="mt-2 space-y-1.5">
                  {STATUS_OPTIONS.map((opt) => (
                    <label
                      key={opt.value}
                      className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={draft.statuses.includes(opt.value)}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            statuses: toggleItem(draft.statuses, opt.value),
                          })
                        }
                      />
                      <span className={`h-2 w-2 rounded-full ${opt.dot}`} />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {showField('Task state') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('taskState')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Task state
                  {draft.taskStates.length > 0 && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      {draft.taskStates.length}
                    </span>
                  )}
                </span>
                {expanded.taskState ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.taskState && (
                <div className="mt-2 space-y-1.5">
                  {[
                    { value: 'active', label: 'Active (Open)' },
                    { value: 'closed', label: 'Closed' },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={draft.taskStates.includes(opt.value)}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            taskStates: toggleItem(draft.taskStates, opt.value),
                          })
                        }
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {owners && showField('Owner') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('owner')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Owner
                  {draft.ownerIds.length > 0 && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      {draft.ownerIds.length}
                    </span>
                  )}
                </span>
                {expanded.owner ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.owner && (
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draft.ownerIds.includes('unassigned')}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          ownerIds: toggleItem(draft.ownerIds, 'unassigned'),
                        })
                      }
                    />
                    <span>Unassigned</span>
                  </label>
                  {owners.map((o) => {
                    const idStr = String(o.userId);
                    return (
                      <label
                        key={o.userId}
                        className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={draft.ownerIds.includes(idStr)}
                          onChange={() =>
                            setDraft({
                              ...draft,
                              ownerIds: toggleItem(draft.ownerIds, idStr),
                            })
                          }
                        />
                        <span>{o.displayName}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {taskLists && showField('Task List') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('taskList')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Task List
                  {draft.taskListIds.length > 0 && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      {draft.taskListIds.length}
                    </span>
                  )}
                </span>
                {expanded.taskList ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.taskList && (
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draft.taskListIds.includes('none')}
                      onChange={() =>
                        setDraft({
                          ...draft,
                          taskListIds: toggleItem(draft.taskListIds, 'none'),
                        })
                      }
                    />
                    <span>No Task List</span>
                  </label>
                  {taskLists.map((tl) => {
                    const idStr = String(tl.id);
                    return (
                      <label
                        key={tl.id}
                        className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={draft.taskListIds.includes(idStr)}
                          onChange={() =>
                            setDraft({
                              ...draft,
                              taskListIds: toggleItem(draft.taskListIds, idStr),
                            })
                          }
                        />
                        <span>
                          {tl.title}
                          {tl.milestoneTitle ? (
                            <span className="ml-1 text-[10px] text-slate-400">
                              ({tl.milestoneTitle})
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {showField('Priority') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('priority')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Priority
                  {draft.priorities.length > 0 && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      {draft.priorities.length}
                    </span>
                  )}
                </span>
                {expanded.priority ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.priority && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                    <label
                      key={p}
                      className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={draft.priorities.includes(p)}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            priorities: toggleItem(draft.priorities, p),
                          })
                        }
                      />
                      <span>P{p}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {showField('Start date') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('startDate')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Start date
                  {(draft.startFrom || draft.startTo) && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      1
                    </span>
                  )}
                </span>
                {expanded.startDate ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.startDate && (
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="mb-0.5 text-slate-500">From</div>
                    <input
                      type="date"
                      value={draft.startFrom}
                      onChange={(e) =>
                        setDraft({ ...draft, startFrom: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 text-slate-500">To</div>
                    <input
                      type="date"
                      value={draft.startTo}
                      onChange={(e) =>
                        setDraft({ ...draft, startTo: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {showField('Due Date') && (
            <div className="py-3">
              <button
                type="button"
                onClick={() => toggleSection('dueDate')}
                className="flex w-full items-center justify-between text-sm font-medium text-slate-800"
              >
                <span>
                  Due Date
                  {(draft.dueFrom || draft.dueTo) && (
                    <span className="ml-2 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                      1
                    </span>
                  )}
                </span>
                {expanded.dueDate ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {expanded.dueDate && (
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="mb-0.5 text-slate-500">From</div>
                    <input
                      type="date"
                      value={draft.dueFrom}
                      onChange={(e) =>
                        setDraft({ ...draft, dueFrom: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 text-slate-500">To</div>
                    <input
                      type="date"
                      value={draft.dueTo}
                      onChange={(e) =>
                        setDraft({ ...draft, dueTo: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 bg-slate-50 p-4">
          <p className="mb-3 text-xs text-slate-600">
            Several choices in one field match any of them; different fields
            must all match.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="rounded-lg bg-[#1d153d] py-2 text-sm font-semibold text-white hover:bg-[#2b2057]"
            >
              Find
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
