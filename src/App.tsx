import { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';
import { DataProvider } from '@/data/providers';
import { AppShell } from '@/layouts/AppShell';
import { LoginPage } from '@/features/auth/LoginPage';
import { JoinPage } from '@/features/auth/JoinPage';
import { ProfileSetup } from '@/features/auth/ProfileSetup';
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

const EmployeeDirectory = lazyRoute(() => import('@/features/admin/EmployeeDirectory').then((m) => ({ default: m.EmployeeDirectory })));
const SettingsPage = lazyRoute(() => import('@/features/admin/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const ReportsPage = lazyRoute(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const NotificationsPage = lazyRoute(() => import('@/features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const AppraisalsPage = lazyRoute(() => import('@/features/appraisal/AppraisalsPage').then((m) => ({ default: m.AppraisalsPage })));
const GalleryPage = lazyRoute(() => import('@/features/gallery/GalleryPage'));
const SHOW_GALLERY = galleryEnabled({ dev: import.meta.env.DEV, context: __BUILD_CONTEXT__ });

function Deactivated() {
  const { signOut } = useAuth();
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '1.5rem', textAlign: 'center' }}>
      <div style={{ maxWidth: 380 }}>
        <div style={{ fontWeight: 800, fontSize: '1.2rem', marginBottom: '.5rem' }}>Account deactivated</div>
        <div style={{ color: 'var(--ink-2)', fontSize: '.86rem', marginBottom: '1.2rem' }}>
          Your ACED Attendance access has been archived. If you think this is a mistake, please contact HR.
        </div>
        <button onClick={signOut} style={{ background: 'var(--navy)', color: '#fff', border: 0, borderRadius: 11, padding: '.7rem 1.4rem', fontWeight: 700, fontSize: '.86rem', cursor: 'pointer' }}>Sign out</button>
      </div>
    </div>
  );
}

function Shell() {
  const { user, status } = useAuth();
  const { pathname } = useLocation(); // Today shows the connection itself, beside its own message
  useServiceWorkerUpdate();
  // Offline clock queue: runs only for the signed-in person, so their queued clocks are sent as them.
  const { show } = useToast();
  const queueUid = status === 'ready' && user && !user.archived ? user.uid : null;
  useEffect(() => (queueUid ? startClockQueue(queueUid, { notify: show, subscribeConnected: subscribeDbConnected }) : undefined), [queueUid, show]);
  if (window.location.pathname === '/join') return <JoinPage />;
  if (SHOW_GALLERY && window.location.pathname === '/ui') return <ErrorBoundary><Suspense fallback={null}><GalleryPage /></Suspense></ErrorBoundary>;
  if (status === 'loading') {
    return <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', color: 'var(--ink-2)' }}>Loading…</div>;
  }
  if (status === 'offline') {
    return <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '1.5rem', textAlign: 'center', color: 'var(--ink-2)' }}>You're offline. Connect once to finish signing in.</div>;
  }
  if (status === 'signed_out') return <LoginPage />;
  if (status === 'no_profile' || !user) return <ProfileSetup />;
  if (user.archived) return <Deactivated />;
  return (
    <AppShell>
      {pathname !== '/' && <ConnectionBanner />}
      <RouteErrorBoundary>
      <Suspense fallback={<div className="ui-new"><LoadingState label="Loading…" /></div>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/attendance" element={<TeamPage />} />
        <Route path="/directory" element={<EmployeeDirectory />} />
        <Route path="/overview" element={<OverviewPage />} />
        <Route path="/month" element={<MonthPage />} />
        <Route path="/leave" element={<LeavePage />} />
        <Route path="/appraisals" element={<AppraisalsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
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
