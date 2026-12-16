import { useState, type FormEvent } from 'react';
import { useAuth } from '../api/auth';
import { Icon } from '../components/icons';
import { Logo } from '../components/Logo';
import { ErrorBanner } from '../components/ui';

const DEMO = [
  { who: 'customer@demo.example.test', role: 'Customer', note: 'Own policies, quotes and claims' },
  { who: 'manager@demo.example.test', role: 'Administrator', note: 'Bootstrap manager: claims queue, analytics, administration' },
];

export function Login() {
  const { signIn } = useAuth();
  const [identity, setIdentity] = useState('customer@demo.example.test');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(identity);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-art">
        <Logo size={36} />
        <div>
          <h2>Insurance operations, built on trust.</h2>
          <p>Quote, bind and service policies, and take claims from first notice to settlement, with every decision made by a person.</p>
          <ul>
            <li><Icon name="check" size={18} />Explainable premiums and bitemporal policy history</li>
            <li><Icon name="check" size={18} />Claims that are paid exactly once</li>
            <li><Icon name="check" size={18} />AI assistance that advises and never decides</li>
          </ul>
        </div>
        <p className="small" style={{ margin: 0 }}>Demonstration environment · all data is synthetic</p>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <h1>Sign in</h1>
          <p className="muted">Demo sign-in against the local identity provider.</p>
          <label htmlFor="identity">Identity</label>
          <input id="identity" value={identity} onChange={(e) => setIdentity(e.target.value)} required autoFocus autoComplete="username" />
          <button type="submit" disabled={busy || !identity.trim()}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <ErrorBanner error={error} />
          <div className="demo-list" aria-label="Demo identities">
            <div className="small muted" style={{ fontWeight: 600 }}>Try a demo identity</div>
            {DEMO.map((d) => (
              <button key={d.who} type="button" className="secondary" onClick={() => setIdentity(d.who)}>
                {d.who}<small>{d.role} · {d.note}</small>
              </button>
            ))}
          </div>
        </form>
      </div>
    </div>
  );
}
