import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Search,
  FolderKanban,
  CheckSquare,
  Calendar,
  Home,
  Users,
  Settings,
  ArrowRight,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  isAdmin,
}) => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const { data: searchTasks = [] } = useQuery({
    queryKey: ['cmd-search', query],
    queryFn: () =>
      apiFetch<any[]>(
        `/search?q=${encodeURIComponent(query.trim())}`,
      ),
    enabled: open && query.trim().length >= 2,
  });

  const { data: allProjects = [] } = useQuery({
    queryKey: ['projects', 'all'],
    queryFn: () => apiFetch<any[]>('/projects?filter=all'),
    enabled: open,
  });

  const navItems = useMemo(() => {
    const base = [
      { id: 'nav-home', label: 'Go to Home Dashboard', to: '/', icon: Home },
      { id: 'nav-projects', label: 'Go to Projects', to: '/projects', icon: FolderKanban },
      { id: 'nav-tasks', label: 'Go to My Tasks', to: '/tasks', icon: CheckSquare },
      { id: 'nav-cal', label: 'Go to Calendar', to: '/calendar', icon: Calendar },
      { id: 'nav-people', label: 'Go to People & Roles', to: '/people', icon: Users },
    ];
    if (isAdmin) {
      base.push({ id: 'nav-settings', label: 'Go to System Settings', to: '/settings', icon: Settings });
    }
    const q = query.trim().toLowerCase();
    return q ? base.filter((b) => b.label.toLowerCase().includes(q)) : base;
  }, [query, isAdmin]);

  const flatItems = useMemo(() => {
    const list: Array<{ id: string; label: string; sub?: string; to: string; kind: string }> = [];
    const q = query.trim().toLowerCase();
    if (q.length >= 1) {
      for (const p of allProjects) {
        if (
          p.name?.toLowerCase().includes(q) ||
          p.code?.toLowerCase().includes(q)
        ) {
          list.push({
            id: `proj-${p.id}`,
            label: `${p.code} — ${p.name}`,
            sub: 'Project',
            to: `/projects/${p.id}`,
            kind: 'project',
          });
        }
      }
    }
    for (const t of searchTasks.slice(0, 8)) {
      list.push({
        id: `task-${t.id}`,
        label: `${t.code} — ${t.title}`,
        sub: `${t.project?.name ?? t.project?.code ?? 'Project'} · ${t.status.replace(/_/g, ' ')}`,
        to: `/projects/${t.projectId}?task=${t.id}`,
        kind: 'task',
      });
    }
    for (const n of navItems) {
      list.push({
        id: n.id,
        label: n.label,
        sub: 'Navigation',
        to: n.to,
        kind: 'nav',
      });
    }
    return list;
  }, [searchTasks, allProjects, query, navItems]);

  useEffect(() => {
    setActiveIdx(0);
  }, [flatItems.length]);

  if (!open) return null;

  const selectItem = (to: string) => {
    navigate(to);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 p-4 pt-20"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(i + 1, Math.max(0, flatItems.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && flatItems[activeIdx]) {
                e.preventDefault();
                selectItem(flatItems[activeIdx].to);
              }
            }}
            placeholder="Type a task code, title, project, or page..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {flatItems.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No matching tasks, projects, or pages.
            </div>
          ) : (
            flatItems.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectItem(item.to)}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition ${
                  idx === activeIdx
                    ? 'bg-[#1d153d] text-white'
                    : 'text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{item.label}</div>
                  {item.sub && (
                    <div
                      className={`text-[11px] ${
                        idx === activeIdx ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {item.sub}
                    </div>
                  )}
                </div>
                <ArrowRight
                  className={`h-3.5 w-3.5 shrink-0 ${
                    idx === activeIdx ? 'text-[#ffbf01]' : 'text-slate-300'
                  }`}
                />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
