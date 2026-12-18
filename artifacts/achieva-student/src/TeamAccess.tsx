import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, CircleAlert, Copy, KeyRound, Mail } from 'lucide-react'
import { boundedRequest } from './academic/bounded-request'
import { postHeaders } from './academic/profile-client'
import { normalizedEmail, validEmail } from './academic/student-email'
import './team-access.css'

type Passwords = { instructor: string; student: string }

export function TeamAccess({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [enterCode, setEnterCode] = useState(false)
  const [passwords, setPasswords] = useState<Passwords | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const address = useRef<HTMLInputElement>(null)
  const verification = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (passwords) {
      heading.current?.focus()
      // Drop the one-time display if this page enters the browser's back/forward cache.
      window.addEventListener('pagehide', onBack)
      return () => window.removeEventListener('pagehide', onBack)
    }
    if (enterCode) verification.current?.focus()
    else address.current?.focus()
    return undefined
  }, [enterCode, passwords, onBack])

  const invitedEmail = normalizedEmail(email)
  function checkAddress() {
    if (validEmail(invitedEmail) && /@(?:[a-z0-9-]+\.)*rutgers\.edu$/.test(invitedEmail))
      return true
    setError('Enter your Rutgers email address.')
    address.current?.focus()
    return false
  }
  function changeStep(next: boolean) {
    if (next && !checkAddress()) return
    setCode('')
    setError('')
    setEmail(invitedEmail)
    setEnterCode(next)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current || !checkAddress()) return
    if (enterCode && !/^\d{8}$/.test(code)) {
      setError('Enter all 8 digits from the email.')
      verification.current?.focus()
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const { res, body } = await boundedRequest(
        enterCode ? '/api/team/activate' : '/api/team/request',
        {
          method: 'POST',
          headers: postHeaders,
          redirect: 'error',
          cache: 'no-store',
          body: JSON.stringify(enterCode ? { email: invitedEmail, code } : { email: invitedEmail }),
        },
      )
      if (!res.ok || body?.ok !== true) {
        if (res.status === 429) setError('Too many attempts. Wait a few minutes and try again.')
        else if (res.status >= 500) setError('Access setup is unavailable. Please try again later.')
        else if (enterCode) setError('Check your code or request a new one.')
        else setError('Check your email address and try again.')
        return
      }
      if (!enterCode) {
        changeStep(true)
        return
      }
      if (
        typeof body.instructor !== 'string' ||
        !body.instructor ||
        typeof body.student !== 'string' ||
        !body.student
      ) {
        setError('Could not display both passwords. Request a new code to recover access.')
        return
      }
      setPasswords({ instructor: body.instructor, student: body.student })
      setCode('')
      setEmail('')
    } catch {
      setError(
        enterCode
          ? 'Activation could not be confirmed. Request a new code to recover both passwords.'
          : 'Delivery could not be confirmed. Check your inbox before requesting another code.',
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  if (passwords) {
    return (
      <>
        <h1 id="loginTitle" ref={heading} tabIndex={-1}>
          Save both passwords
        </h1>
        <p>
          These passwords appear only once. Save each with its user ID in your password manager
          before you leave.
        </p>
        <IssuedPassword profile="instructor" password={passwords.instructor} />
        <IssuedPassword profile="student" password={passwords.student} />
        <button type="button" className="entrySubmit" onClick={onBack}>
          Back to sign in <ArrowRight size={18} aria-hidden="true" />
        </button>
      </>
    )
  }
  return (
    <>
      <h1 id="loginTitle">{enterCode ? 'Check your email' : 'Team access'}</h1>
      <p>
        {enterCode
          ? 'If your address is on the team list, look for an 8-digit code from Achieva. It expires in 15 minutes.'
          : 'Use your invited Rutgers address to activate or recover both profiles.'}
      </p>
      <form onSubmit={submit} noValidate aria-busy={busy}>
        <label htmlFor="teamEmail">Rutgers email</label>
        <div className="entryField">
          <Mail size={19} aria-hidden="true" />
          <input
            id="teamEmail"
            ref={address}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            disabled={busy}
            readOnly={enterCode}
            maxLength={254}
            required
            onChange={(e) => {
              setEmail(e.target.value)
              setError('')
            }}
          />
        </div>
        {enterCode && (
          <>
            <label htmlFor="teamCode">Verification code</label>
            <div className="entryField">
              <KeyRound size={19} aria-hidden="true" />
              <input
                id="teamCode"
                ref={verification}
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={20}
                disabled={busy}
                value={code}
                required
                aria-describedby="teamRecovery"
                onChange={(e) => {
                  setCode(e.target.value.replace(/[\s-]/g, ''))
                  setError('')
                }}
              />
            </div>
            <p id="teamRecovery">
              If you already have access, confirming this code replaces both passwords and signs you
              out of all sessions. Your records stay saved.
            </p>
          </>
        )}
        {error && (
          <p className="entryError" role="alert">
            <CircleAlert size={17} aria-hidden="true" />
            {error}
          </p>
        )}
        <button type="submit" className="entrySubmit" disabled={busy}>
          {enterCode
            ? busy
              ? 'Checking code…'
              : 'Get both passwords'
            : busy
              ? 'Sending…'
              : 'Send code'}
          {!busy && <ArrowRight size={18} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="teamAccessLink"
          disabled={busy}
          onClick={() => changeStep(!enterCode)}
        >
          {enterCode ? 'Change email or request a new code' : 'I already have a code'}
        </button>
      </form>
      <button type="button" className="teamAccessLink" onClick={onBack} disabled={busy}>
        Back to sign in
      </button>
    </>
  )
}

function IssuedPassword({ profile, password }: { profile: keyof Passwords; password: string }) {
  const field = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(password)
      setStatus('Copied')
    } catch {
      field.current?.focus()
      field.current?.select()
      setStatus('Copy the selected password.')
    }
  }
  return (
    <div className="teamPassword">
      <label htmlFor={profile + 'Password'}>
        User ID <code>{profile}</code>
      </label>
      <div className="entryField">
        <input
          id={profile + 'Password'}
          ref={field}
          readOnly
          autoComplete="off"
          aria-label={profile + ' password'}
          value={password}
          spellCheck={false}
          onFocus={(e) => e.target.select()}
        />
        <button type="button" onClick={copy} aria-label={'Copy ' + profile + ' password'}>
          <Copy size={18} aria-hidden="true" />
        </button>
      </div>
      <span role="status">{status}</span>
    </div>
  )
}
