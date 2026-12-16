import { useAuth } from '../api/auth';
import { AdminDashboard } from './dashboards/AdminDashboard';
import { CustomerDashboard } from './dashboards/CustomerDashboard';
import { OfficerDashboard } from './dashboards/OfficerDashboard';

/** One route, three views: the role decides which one. The server still enforces what each role may read. */
export function Dashboard() {
  const { me } = useAuth();
  if (me?.role === 'MANAGER') return <AdminDashboard />;
  if (me?.role === 'ASSESSOR') return <OfficerDashboard />;
  return <CustomerDashboard />;
}
