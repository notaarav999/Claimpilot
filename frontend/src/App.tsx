import { Navigate, Route, Routes } from 'react-router-dom';
import { isStaff, useAuth } from './api/auth';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { Admin } from './pages/Admin';
import { ClaimDetail } from './pages/ClaimDetail';
import { ClaimNew } from './pages/ClaimNew';
import { Claims } from './pages/Claims';
import { Dashboard } from './pages/Dashboard';
import { Documents } from './pages/Documents';
import { Notifications } from './pages/Notifications';
import { Settings } from './pages/Settings';
import { Login } from './pages/Login';
import { PolicyDetail } from './pages/PolicyDetail';
import { Policies } from './pages/Policies';
import { NewQuote, QuoteDetail, Quotes } from './pages/Quotes';
import { lazy, Suspense, type ReactElement } from 'react';

// The charting library is the biggest dependency and only analytics uses it, so it loads on demand.
const Analytics = lazy(() => import('./pages/Analytics').then((m) => ({ default: m.Analytics })));

function Only({ allow, children }: { allow: (role: ReturnType<typeof useAuth>['me']) => boolean; children: ReactElement }) {
  const { me } = useAuth();
  return allow(me) ? children : <Navigate to="/" replace />;
}

export function App() {
  const { me, loading } = useAuth();
  if (loading) return <Loading what="Signing in" />;
  if (!me) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="policies" element={<Policies />} />
        <Route path="policies/:id" element={<PolicyDetail />} />
        <Route path="quotes" element={<Quotes />} />
        <Route path="quotes/new" element={<NewQuote />} />
        <Route path="quotes/:id" element={<QuoteDetail />} />
        <Route path="claims" element={<Claims />} />
        <Route path="claims/new" element={<ClaimNew />} />
        <Route path="claims/:id" element={<ClaimDetail />} />
        <Route path="documents" element={<Documents />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="settings" element={<Settings />} />
        <Route path="officer" element={<Only allow={isStaff}><Claims queue /></Only>} />
        <Route path="analytics" element={<Only allow={isStaff}><Suspense fallback={<Loading what="Loading analytics" />}><Analytics /></Suspense></Only>} />
        <Route path="admin" element={<Only allow={(m) => m?.role === 'MANAGER'}><Admin /></Only>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
