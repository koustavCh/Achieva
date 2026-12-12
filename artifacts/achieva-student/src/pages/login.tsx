import { useState, type FormEvent } from 'react';
import { Activity, ArrowRight, BookOpen, GraduationCap, LockKeyhole } from 'lucide-react';
import { useLocation } from 'wouter';

export type DemoRole = 'student' | 'advisor';
export type DemoSession = { role: DemoRole; username: string };

export function readDemoSession(): DemoSession | null {
  try {
    const role = sessionStorage.getItem('achieva-role');
    const username = sessionStorage.getItem('achieva-username');
    return (role === 'student' || role === 'advisor') && username ? { role, username } : null;
  } catch { return null; }
}

export function clearDemoSession() {
  sessionStorage.removeItem('achieva-role');
  sessionStorage.removeItem('achieva-username');
}

export default function LoginPage({ onSignedIn }: { onSignedIn: (session: DemoSession) => void }) {
  const [, setLocation] = useLocation();
  const [role, setRole] = useState<DemoRole>(() => readDemoSession()?.role ?? 'student');
  const [username, setUsername] = useState(() => readDemoSession()?.username ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password.trim()) {
      setError('Enter a username and password to continue.');
      return;
    }
    const session = { role, username: username.trim() };
    sessionStorage.setItem('achieva-role', role);
    sessionStorage.setItem('achieva-username', session.username);
    onSignedIn(session);
    setLocation(role === 'advisor' ? '/advisor' : '/');
  };

  return <main className="login-page">
    <section className="login-brand-panel">
      <div className="login-brand"><span className="brand-mark"><Activity /></span>Achieva</div>
      <div className="login-copy">
        <div className="eyebrow">A BETTER WAY THROUGH THE SEMESTER</div>
        <h1>Make room<br />for your next<br /><em>good thing.</em></h1>
        <p>Your courses, your progress, your people — all in one thoughtful place.</p>
      </div>
      <div className="login-footnote"><span className="login-orbit"><BookOpen /></span><span>One clear view of what matters.<br /><b>Built for the way students learn.</b></span></div>
      <div className="login-decoration" aria-hidden="true"><i /><i /><i /></div>
    </section>
    <section className="login-form-panel">
      <div className="login-mobile-brand"><span className="brand-mark"><Activity /></span>Achieva</div>
      <div className="login-form-wrap">
        <div className="login-kicker">WELCOME TO ACHIEVA</div>
        <h2>Pick up where<br />you’re headed.</h2>
        <p className="login-sub">Sign in to your academic workspace.</p>
        <div className="role-picker" role="group" aria-label="Choose account role">
          <button type="button" className={role === 'student' ? 'selected' : ''} onClick={() => { setRole('student'); setError(''); }} aria-pressed={role === 'student'} data-testid="button-role-student"><GraduationCap />Student</button>
          <button type="button" className={role === 'advisor' ? 'selected' : ''} onClick={() => { setRole('advisor'); setError(''); }} aria-pressed={role === 'advisor'} data-testid="button-role-advisor"><BookOpen />Advisor</button>
        </div>
        <form onSubmit={submit} noValidate>
          <label htmlFor="demo-username">Username</label>
          <input id="demo-username" autoComplete="username" value={username} onChange={(e) => { setUsername(e.target.value); setError(''); }} placeholder="Your username" data-testid="input-login-username" />
          <label htmlFor="demo-password">Password</label>
          <div className="password-field"><input id="demo-password" type="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} placeholder="Your password" data-testid="input-login-password" /><LockKeyhole aria-hidden="true" /></div>
          {error && <div className="login-error" role="alert" data-testid="text-login-error">{error}</div>}
          <button className="login-submit" type="submit" data-testid="button-login-submit">Continue as {role}<ArrowRight /></button>
        </form>
        <div className="demo-note"><span>DEMO ACCESS</span><p>Use any non-empty username and password. No password is saved.</p></div>
      </div>
      <div className="login-legal">A little more clarity for every kind of learner.</div>
    </section>
  </main>;
}
