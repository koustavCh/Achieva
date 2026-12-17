import { useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  UserRound,
  ShieldCheck,
  CircleAlert,
} from 'lucide-react'
import { postHeaders } from './academic/profile-client'
import { boundedRequest } from './academic/bounded-request'
import './login.css'

export function Login({ notice, onLogin }: { notice: string; onLogin: (token: string) => void }) {
  const [userId, setId] = useState('')
  const [password, setPassword] = useState('')
  const [visible, reveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(notice)
  const pending = useRef(false)
  const user = useRef<HTMLInputElement>(null)
  const secret = useRef<HTMLInputElement>(null)
  const account = userId.trim().toLowerCase()
  function pick(id: string) {
    if (account !== id) setPassword('')
    reveal(false)
    setError('')
    setId(id)
    secret.current?.focus()
  }
  async function login(e: FormEvent) {
    e.preventDefault()
    if (busy || pending.current) return
    if (!account || !password) {
      setError(!account ? 'Enter your user ID.' : 'Enter your password.')
      if (!account) user.current?.focus()
      else secret.current?.focus()
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const { res, body } = await boundedRequest('/api/login', {
        method: 'POST',
        headers: postHeaders,
        redirect: 'error',
        body: JSON.stringify({ userId: account, password }),
        cache: 'no-store',
      })
      if (!res.ok || !body.token) {
        setError(body.error || 'Could not sign in. Please try again.')
        setPassword('')
        reveal(false)
        requestAnimationFrame(() => secret.current?.focus())
        return
      }
      onLogin(body.token)
    } catch {
      setPassword('')
      reveal(false)
      setError('Sign-in could not be confirmed. Check your connection and try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <main className="entryPage">
      <section className="entryScene" aria-label="Achieva">
        <div className="entryBrand">
          <svg viewBox="0 0 42 40" fill="none" width="42" height="40" aria-hidden="true">
            <path d="M2 35 16.8 5.7a5 5 0 0 1 8.9 0L40 35H29L21 17.6 12.8 35H2Z" fill="white" />
            <path d="M6 35 28.5 18.3 32 25 19.5 35H6Z" fill="#73d5ff" />
            <path d="M25.8 27.2 29 35h11l-6.5-13.3z" fill="#c2d4ff" />
          </svg>
          Achieva
        </div>
        <p>
          Your semester,
          <br />
          <span>in focus.</span>
        </p>
        <img src="/campus.svg" alt="" className="entryCampus" />
      </section>
      <section className="entrySide" aria-labelledby="loginTitle">
        <div className="entryForm">
          <h1 id="loginTitle">Welcome back</h1>
          <p>Sign in to your Achieva workspace.</p>
          <form onSubmit={login} noValidate aria-busy={busy}>
            <fieldset disabled={busy}>
              <legend>Choose a sample user ID</legend>
              <div className="entryShortcuts">
                <button
                  type="button"
                  aria-pressed={account === 'instructor'}
                  onClick={() => pick('instructor')}
                >
                  <BookOpen size={19} />
                  Instructor
                </button>
                <button
                  type="button"
                  aria-pressed={account === 'student'}
                  onClick={() => pick('student')}
                >
                  <GraduationCap size={21} />
                  Student
                </button>
              </div>
            </fieldset>
            <label htmlFor="achUser">User ID</label>
            <div className="entryField">
              <UserRound size={19} aria-hidden="true" />
              <input
                id="achUser"
                ref={user}
                name="username"
                autoCapitalize="none"
                autoComplete="username"
                spellCheck={false}
                required
                maxLength={100}
                value={userId}
                disabled={busy}
                onChange={(e) => {
                  setId(e.target.value)
                  setError('')
                }}
                placeholder="Enter your user ID"
              />
            </div>
            <label htmlFor="achPassword">Password</label>
            <div className="entryField">
              <KeyRound size={19} aria-hidden="true" />
              <input
                id="achPassword"
                ref={secret}
                name="password"
                autoComplete="current-password"
                type={visible ? 'text' : 'password'}
                value={password}
                required
                maxLength={256}
                disabled={busy}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setError('')
                }}
                placeholder="Enter your password"
              />
              <button
                type="button"
                aria-label={visible ? 'Hide password' : 'Show password'}
                disabled={busy}
                onClick={() => reveal((v) => !v)}
              >
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
            {error && (
              <p className="entryError" role="alert">
                <CircleAlert size={17} />
                {error}
              </p>
            )}
            <button type="submit" className="entrySubmit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy && <ArrowRight size={18} />}
            </button>
          </form>
          <div className="entryPrivacy">
            <ShieldCheck size={17} />
            Private workspace
          </div>
        </div>
        <a className="entrySignout" href="/signout-with-chatgpt?return_to=/" target="_top">
          Sign out of ChatGPT
        </a>
      </section>
    </main>
  )
}
