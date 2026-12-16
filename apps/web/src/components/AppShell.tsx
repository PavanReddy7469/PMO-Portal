import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  Home,
  FolderKanban,
  CheckSquare,
  Calendar,
  Search,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  Plus,
  Bell,
} from 'lucide-react';
import { AuthUser, apiFetch } from '../lib/api';
import { useToast } from './Toast';
import { CommandPalette } from './CommandPalette';

interface AppShellProps {
  user: AuthUser;
  pageTitle: string;
  onLoggedOut: () => void;
}

export const AppShell: React.FC<AppShellProps> = ({
  user,
  pageTitle,
  onLoggedOut,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [notifPref, setNotifPref] = useState<'EMAIL' | 'WEB' | 'DIGEST'>('EMAIL');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { notify } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!prefsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPrefsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    apiFetch<{ notificationPreference: 'EMAIL' | 'WEB' | 'DIGEST' }>('/auth/preferences')
      .then((res) => {
        if (res?.notificationPreference) setNotifPref(res.notificationPreference);
      })
      .catch(() => {});
    return () => window.removeEventListener('keydown', onKey);
  }, [prefsOpen]);

  useEffect(() => {
    if (!notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-notif-container]')) {
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [notifOpen]);

  useEffect(() => {
    if (!user?.id) return;
    const socket = io('/', { withCredentials: true });
    socket.emit('user:join', { userId: user.id });
    socket.on('notification:new', (payload: any) => {
      qc.invalidateQueries({ queryKey: ['in-app-notifications'] });
      if (payload?.title) {
        notify(payload.title);
      }
    });
    return () => {
      socket.emit('user:leave', { userId: user.id });
      socket.disconnect();
    };
  }, [user?.id, qc, notify]);

  const { data: notifData } = useQuery({
    queryKey: ['in-app-notifications'],
    queryFn: () =>
      apiFetch<{
        unreadCount: number;
        items: Array<{
          id: number;
          title: string;
          body: string;
          link: string | null;
          isRead: boolean;
          createdAt: string;
        }>;
      }>('/notifications'),
    refetchInterval: 30000,
  });

  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleLogout = async () => {
    await apiFetch('/auth/logout', { method: 'POST' });
    onLoggedOut();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
      isActive
        ? 'bg-[#ffbf01] text-[#1d153d] font-semibold'
        : 'text-slate-200 hover:bg-[#2b2057] hover:text-white'
    }`;

  const SidebarContent = () => (
    <div className="flex h-full flex-col justify-between bg-[#1d153d] text-white">
      <div>
        <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ffbf01] text-sm font-extrabold text-[#1d153d]">
            SB
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-wide">SUPERBEE</div>
            <div className="text-[11px] text-slate-300">PROJECTS & TASKS</div>
          </div>
        </div>

        <div className="px-3 py-4">
          <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Workspace
          </div>
          <nav className="space-y-1">
            <NavLink to="/" end className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <Home className="h-4 w-4" />
              Home
            </NavLink>
            <NavLink to="/projects" className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <FolderKanban className="h-4 w-4" />
              Projects
            </NavLink>
            <NavLink to="/tasks" className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <CheckSquare className="h-4 w-4" />
              Tasks
            </NavLink>
            <NavLink to="/calendar" className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <Calendar className="h-4 w-4" />
              Calendar
            </NavLink>
            <NavLink to="/search" className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <Search className="h-4 w-4" />
              Search
            </NavLink>
          </nav>

          <div className="mb-2 mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Administration
          </div>
          <nav className="space-y-1">
            <NavLink to="/people" className={navLinkClass} onClick={() => setMobileOpen(false)}>
              <Users className="h-4 w-4" />
              People & Roles
            </NavLink>
            {user.appRole === 'ADMINISTRATOR' && (
              <NavLink to="/settings" className={navLinkClass} onClick={() => setMobileOpen(false)}>
                <Settings className="h-4 w-4" />
                Settings
              </NavLink>
            )}
          </nav>
        </div>
      </div>

      <div className="border-t border-white/10 p-3 space-y-2">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#ffbf01] text-xs font-extrabold text-[#1d153d]">
            {initials}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-white">
              {user.name}
            </div>
            <div className="text-[10px] capitalize text-slate-300">
              {user.appRole.toLowerCase()}
            </div>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-[#2b2057] hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop rail */}
      <aside className="hidden w-60 shrink-0 md:block">
        <div className="sticky top-0 h-screen">
          <SidebarContent />
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="w-64 shrink-0">
            <SidebarContent />
          </div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileOpen(false)}
          >
            <button
              aria-label="Close navigation"
              className="m-3 rounded-md bg-white p-1.5 text-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-base font-bold text-[#1d153d] sm:text-lg">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              title="Quick Jump (Ctrl+K)"
              className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-500 hover:border-slate-300 hover:bg-slate-100 sm:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Quick jump</span>
              <kbd className="rounded bg-white px-1 py-0.5 text-[10px] font-semibold text-slate-400">
                Ctrl K
              </kbd>
            </button>
            <NavLink
              to="/projects"
              title="Projects & Quick Create"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#1d153d]"
            >
              <Plus className="h-4 w-4" />
            </NavLink>
            <div className="relative" data-notif-container>
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                title="Notifications"
                aria-label="Notifications"
                className="relative rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#1d153d]"
              >
                <Bell className="h-4 w-4" />
                {(notifData?.unreadCount ?? 0) > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {notifData!.unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-xl z-50">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <span className="text-xs font-bold text-[#1d153d]">
                      Notifications
                    </span>
                    <div className="flex items-center gap-2">
                      {(notifData?.unreadCount ?? 0) > 0 && (
                        <button
                          onClick={async () => {
                            await apiFetch('/notifications/read-all', {
                              method: 'POST',
                            });
                            qc.invalidateQueries({
                              queryKey: ['in-app-notifications'],
                            });
                          }}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setPrefsOpen(true);
                        }}
                        title="Notification Preferences"
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-[#1d153d]"
                      >
                        <Settings className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                    {(notifData?.items ?? []).length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No notifications yet.
                      </div>
                    ) : (
                      (notifData?.items ?? []).map((n) => (
                        <button
                          key={n.id}
                          onClick={async () => {
                            if (!n.isRead) {
                              await apiFetch(`/notifications/${n.id}/read`, {
                                method: 'POST',
                              });
                              qc.invalidateQueries({
                                queryKey: ['in-app-notifications'],
                              });
                            }
                            setNotifOpen(false);
                            if (n.link) navigate(n.link);
                          }}
                          className={`block w-full px-4 py-2.5 text-left hover:bg-slate-50 ${
                            n.isRead ? 'opacity-70' : 'bg-indigo-50/40'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900">
                            {n.title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600">
                            {n.body}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <span className="hidden text-sm font-medium text-slate-600 sm:inline">
              {user.displayName}
            </span>
            <div
              title={user.displayName}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1d153d] text-xs font-bold text-[#ffbf01]"
            >
              {initials}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        isAdmin={user.appRole === 'ADMINISTRATOR'}
      />

      {prefsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPrefsOpen(false)}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#1d153d]">
                Notification Preferences
              </h2>
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Notification Delivery Mode
                </label>
                <select
                  value={notifPref}
                  onChange={(e) => setNotifPref(e.target.value as any)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="EMAIL">Email + In-App Alerts</option>
                  <option value="WEB">In-App Web Alerts Only</option>
                  <option value="DIGEST">Daily IST Digest Summaries (09:15 &amp; 16:15)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPrefsOpen(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/auth/preferences', {
                      method: 'PATCH',
                      body: JSON.stringify({
                        notificationPreference: notifPref,
                      }),
                    });
                    notify('Notification preferences saved');
                    setPrefsOpen(false);
                  }}
                  className="rounded-lg bg-[#1d153d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2b2057]"
                >
                  Save Preferences
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
