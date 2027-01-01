import { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';
import { DataProvider } from '@/data/providers';
import { AppShell } from '@/layouts/AppShell';
import { Closed, LoginPage, NoSignalYet, NotSetUp, Starting } from '@/features/auth/LoginPage';
import { HomePage } from '@/features/today/TodayPage';
import { OverviewPage } from '@/features/overview/OverviewPage';
import { TeamPage } from '@/features/team/TeamPage';
import { MonthPage } from '@/features/month/MonthPage';
import { LeavePage } from '@/features/leave/LeavePage';
import { ToastProvider as UiToastProvider, ConnectionBanner, LoadingState, useToast } from '@/ui/components';
import { ErrorBoundary } from '@/ui/ErrorBoundary';
import { RouteErrorBoundary } from '@/ui/RouteErrorBoundary';
import { lazyRoute } from '@/data/lazyRoute';
import { useServiceWorkerUpdate } from '@/data/swUpdate';
import { startClockQueue } from '@/data/clockQueue';
import { subscribeDbConnected } from '@/data/connection';
import { galleryEnabled } from '@/features/gallery/galleryEnabled';

const AdminPage = lazyRoute(() => import('@/features/admin/AdminPage').then((m) => ({ default: m.AdminPage })));
const ReportsPage = lazyRoute(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const NotificationsPage = lazyRoute(() => import('@/features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const AppraisalsPage = lazyRoute(() => import('@/features/appraisal/AppraisalsPage').then((m) => ({ default: m.AppraisalsPage })));
const GalleryPage = lazyRoute(() => import('@/features/gallery/GalleryPage'));
const ProfilePage = lazyRoute(() => import('@/features/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const BoardPage = lazyRoute(() => import('@/features/board/BoardPage').then((m) => ({ default: m.BoardPage })));
const RollCallPage = lazyRoute(() => import('@/features/rollcall/RollCallPage').then((m) => ({ default: m.RollCallPage })));
const JoinPage = lazyRoute(() => import('@/features/auth/JoinPage').then((m) => ({ default: m.JoinPage })));
const SHOW_GALLERY = galleryEnabled({ dev: import.meta.env.DEV, context: __BUILD_CONTEXT__ });

function Shell() {
  const { user, fbUser, status, signOut } = useAuth();
  const { pathname } = useLocation(); // Today shows the connection itself, beside its own message
  useServiceWorkerUpdate();
  // Offline clock queue: runs only for the signed-in person, so their queued clocks are sent as them.
  const { show } = useToast();
  const queueUid = status === 'ready' && user && !user.archived ? user.uid : null;
  useEffect(() => (queueUid ? startClockQueue(queueUid, { notify: show, subscribeConnected: subscribeDbConnected }) : undefined), [queueUid, show]);
  if (pathname === '/join') return <ErrorBoundary><Suspense fallback={<Starting />}><JoinPage /></Suspense></ErrorBoundary>;
  if (SHOW_GALLERY && window.location.pathname === '/ui') return <ErrorBoundary><Suspense fallback={null}><GalleryPage /></Suspense></ErrorBoundary>;
  if (status === 'loading') return <Starting />;
  if (status === 'offline') return <NoSignalYet />;
  if (status === 'signed_out') return <LoginPage />;
  if (status === 'no_profile' || !user) return <NotSetUp email={fbUser?.email} onBack={() => void signOut()} />;
  if (user.archived) return <Closed onBack={() => void signOut()} />;
  // The arrivals board fills a screen of its own, with no menus.
  if (pathname === '/board') return <ErrorBoundary><Suspense fallback={<Starting />}><BoardPage /></Suspense></ErrorBoundary>;
  return (
    <AppShell>
      {pathname !== '/' && <ConnectionBanner />}
      <RouteErrorBoundary>
      <Suspense fallback={<div className="ui-new"><LoadingState label="Loading…" /></div>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/attendance" element={<TeamPage />} />
        <Route path="/directory" element={<AdminPage />} />
        <Route path="/overview" element={<OverviewPage />} />
        <Route path="/month" element={<MonthPage />} />
        <Route path="/leave" element={<LeavePage />} />
        <Route path="/appraisals" element={<AppraisalsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<Navigate to="/directory?tab=settings" replace />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/rollcall" element={<RollCallPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </RouteErrorBoundary>
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <UiToastProvider>
          <AuthProvider>
            {/* Last line of defence: a crash outside a screen (shell, providers' consumers) still gets a Reload. */}
            <DataProvider><BrowserRouter><ErrorBoundary><Shell /></ErrorBoundary></BrowserRouter></DataProvider>
          </AuthProvider>
        </UiToastProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
