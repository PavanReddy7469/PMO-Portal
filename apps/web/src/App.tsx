import React, { Suspense, lazy } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router-dom';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { apiFetch, AuthUser } from './lib/api';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/Toast';
import { LoginPage } from './pages/LoginPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';

const HomePage = lazy(() =>
  import('./pages/HomePage').then((m) => ({ default: m.HomePage })),
);
const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const ProjectWorkspacePage = lazy(() =>
  import('./pages/ProjectWorkspacePage').then((m) => ({
    default: m.ProjectWorkspacePage,
  })),
);
const MyTasksPage = lazy(() =>
  import('./pages/MyTasksPage').then((m) => ({ default: m.MyTasksPage })),
);
const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })),
);
const SearchPage = lazy(() =>
  import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })),
);
const PeoplePage = lazy(() =>
  import('./pages/PeoplePage').then((m) => ({ default: m.PeoplePage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

function getPageTitle(pathname: string, userName?: string): string {
  if (pathname === '/') return userName ? `Dashboard for ${userName}` : 'Dashboard';
  if (pathname.startsWith('/projects')) return 'Projects';
  if (pathname.startsWith('/tasks')) return 'My Tasks';
  if (pathname.startsWith('/calendar')) return 'Calendar';
  if (pathname.startsWith('/search')) return 'Search';
  if (pathname.startsWith('/people')) return 'People & Roles';
  if (pathname.startsWith('/settings')) return 'Settings';
  return 'SUPERBEE PMO';
}

const AuthenticatedApp: React.FC = () => {
  const qc = useQueryClient();
  const location = useLocation();

  const {
    data: user,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<AuthUser>('/auth/me'),
  });

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading SUPERBEE PMO...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['auth-me'] });
        }}
      />
    );
  }

  // BR-36: Forced password change gate
  if (user.mustChangePassword) {
    return (
      <ChangePasswordPage
        user={user}
        onChanged={() => refetch()}
        onLogout={() => qc.setQueryData(['auth-me'], null)}
      />
    );
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-sm text-slate-500">
          Loading view...
        </div>
      }
    >
      <Routes>
        <Route
          element={
            <AppShell
              user={user}
              pageTitle={getPageTitle(location.pathname, user.name)}
              onLoggedOut={() => qc.setQueryData(['auth-me'], null)}
            />
          }
        >
          <Route path="/" element={<HomePage />} />
          <Route path="/projects" element={<ProjectsPage user={user} />} />
          <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          <Route path="/tasks" element={<MyTasksPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/people" element={<PeoplePage />} />
          <Route
            path="/settings"
            element={
              user.appRole === 'ADMINISTRATOR' ? (
                <SettingsPage />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
};

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthenticatedApp />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
