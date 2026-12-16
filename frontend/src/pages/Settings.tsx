import { useAuth } from '../api/auth';
import { ROLE_LABEL } from '../components/Layout';
import { Card, GapPanel, PageHeader } from '../components/ui';
import { initials } from '../format';

const CAPABILITIES: Record<string, string[]> = {
  CUSTOMER: ['Get quotes and buy policies', 'View and change your own policies', 'Report claims and upload documents'],
  AGENT: ['Quote and sell on behalf of customers', 'View policies and claims you sold'],
  ASSESSOR: ['Everything a customer can do', 'Work the claims queue: triage, assess, approve within your limit, settle', 'See fraud signals and request AI advisory insights'],
  MANAGER: ['Everything a claims officer can do, with a higher approval limit', 'Assign staff roles and publish products', 'Retry failed refunds and run renewals'],
};

export function Settings() {
  const { me, signOut } = useAuth();
  if (!me) return null;
  return (
    <>
      <PageHeader title="Settings" subtitle="Your account on this device." />
      <div className="two">
        <Card title="Profile">
          <div className="row" style={{ marginBottom: '1rem' }}>
            <span className="avatar" style={{ width: 52, height: 52, fontSize: '1.05rem' }} aria-hidden="true">{initials(me.subject)}</span>
            <div><strong style={{ wordBreak: 'break-all' }}>{me.subject}</strong><div className="muted">{ROLE_LABEL[me.role]}</div></div>
          </div>
          <dl><dt>Identity</dt><dd className="mono" style={{ wordBreak: 'break-all' }}>{me.subject}</dd><dt>Role</dt><dd>{ROLE_LABEL[me.role]}</dd></dl>
        </Card>
        <Card title="What your role can do">
          <ul>{CAPABILITIES[me.role].map((c) => <li key={c}>{c}</li>)}</ul>
          <p className="small muted">The server enforces these permissions on every request; the menus only hide what you could not use.</p>
        </Card>
      </div>
      <Card title="Session">
        <p className="muted">You are signed in with a short-lived token held for this browser tab only. Signing out clears it.</p>
        <button className="secondary" onClick={signOut}>Sign out</button>
      </Card>
      <GapPanel items={['Editing your profile, password and notification preferences: identity is managed by the identity provider, and the API has no preferences endpoint.']} />
    </>
  );
}
