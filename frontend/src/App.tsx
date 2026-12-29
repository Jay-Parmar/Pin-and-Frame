import { ArrowRight, Eye, EyeOff, LogOut, Map, NotebookTabs, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { api, messageFor, OWNER_SESSION_REQUIRED_EVENT } from './api'
import type { Session } from './api'
import { ArchivePage } from './ArchivePage'
import { ImportsPage } from './ImportsPage'
import { confirmDiscard, useQueryParams } from './navigation'
import { TripsPage } from './TripsPage'

function Brand() {
  return (
    <span className="brand">
      <svg className="brand-icon" aria-hidden="true" viewBox="0 0 40 40" fill="none">
        <path d="M5 14V6h8m14 0h8v8M5 26v8h8m14 0h8v-8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M20 31c-3-3.4-9-9.9-9-15a9 9 0 0 1 18 0c0 5.1-6 11.6-9 15Z" fill="currentColor"/>
        <circle cx="20" cy="16" r="3.6" fill="#ec805b" />
      </svg>
      <span>Pin &amp; Frame</span>
    </span>
  )
}

function SignIn({ onSignIn, notice }: { onSignIn: (session: Session) => void; notice: string }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      const session = await api<Session>('session/login/', {
        method: 'POST',
        body: { username: fields.get('username'), password: fields.get('password') },
      })
      onSignIn(session)
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell auth-layout">
      <div className="auth-art" aria-hidden="true" />
      <div className="auth-card auth-panel">
        <Brand />
        <div className="auth-heading">
          <h1>Sign in</h1>
          <p className="muted" role={notice ? 'status' : undefined}>{notice || 'Open your private travel archive.'}</p>
        </div>
        <form className="form-stack" onSubmit={signIn}>
          <label>Username<input autoComplete="username" name="username" required /></label>
          <div className="password-field">
            <label>Password<input autoComplete="current-password" name="password" type={showPassword ? 'text' : 'password'} required /></label>
            <button
              className="icon-button password-toggle"
              type="button"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button primary auth-submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={18} aria-hidden="true" />
          </button>
        </form>
      </div>
    </main>
  )
}

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionNotice, setSessionNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const sessionRequest = useRef<AbortController | null>(null)
  const { params, change, navigate } = useQueryParams()
  const requestedView = params.get('view')
  const view = requestedView === 'trips' || requestedView === 'imports' ? requestedView : 'archive'

  // Keep the signed-in shell when moving between pages. Leave modified clicks,
  // downloads and fragment links to the browser.
  function openPage(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (!(event.target instanceof Element)) return
    const link = event.target.closest('a')
    if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute('download')) return
    const url = new URL(link.href)
    const next = url.searchParams.get('view')
    if (url.origin !== location.origin || url.pathname !== location.pathname || url.hash || !next || next === view) return
    event.preventDefault()
    if (!confirmDiscard('Discard unsaved changes and leave this page?')) return
    navigate(url.searchParams)
    window.scrollTo(0, 0)
    document.getElementById('app-content')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    const title = view === 'archive' ? 'Archive' : view === 'trips' ? 'Trips' : 'Imports'
    document.title = session?.authenticated ? title + ' · Pin & Frame' : 'Pin & Frame'
  }, [view, session?.authenticated])

  const replaceSession = useCallback((next: Session) => {
    sessionRequest.current?.abort()
    setLoadError('')
    setSessionNotice('')
    setSession(next)
  }, [])

  useEffect(() => {
    function refreshSession() {
      sessionRequest.current?.abort()
      const request = new AbortController()
      sessionRequest.current = request
      const { signal } = request
      api<Session>('session/', { signal }).then((next) => {
        if (!signal.aborted) {
          setLoadError('')
          setSession(next)
        }
      }).catch((error) => {
        if (!signal.aborted) setLoadError(messageFor(error))
      })
    }
    function checkRestoredSession(event: PageTransitionEvent) {
      if (!event.persisted) return
      setSession(null)
      setLoadError('')
      refreshSession()
    }
    function signOutOtherTab(event: StorageEvent) {
      if (event.key !== 'pinframe:signed-out') return
      replaceSession({ authenticated: false, username: null })
    }
    function requireSignIn() {
      replaceSession({ authenticated: false, username: null })
      setSessionNotice('Your session ended. Sign in to continue.')
    }
    function checkVisibleSession() {
      if (document.visibilityState === 'visible') refreshSession()
    }
    refreshSession()
    window.addEventListener('pageshow', checkRestoredSession)
    window.addEventListener('storage', signOutOtherTab)
    window.addEventListener(OWNER_SESSION_REQUIRED_EVENT, requireSignIn)
    document.addEventListener('visibilitychange', checkVisibleSession)
    return () => {
      sessionRequest.current?.abort()
      window.removeEventListener('pageshow', checkRestoredSession)
      window.removeEventListener('storage', signOutOtherTab)
      window.removeEventListener(OWNER_SESSION_REQUIRED_EVENT, requireSignIn)
      document.removeEventListener('visibilitychange', checkVisibleSession)
    }
  }, [replaceSession])

  async function signOut() {
    if (!confirmDiscard('Discard unsaved changes and sign out?')) return
    setSignOutError('')
    setSigningOut(true)
    try {
      replaceSession(await api<Session>('session/logout/', { method: 'POST' }))
      try {
        localStorage.setItem('pinframe:signed-out', String(Date.now()))
      } catch {
        // The session is already closed when browser storage is blocked.
      }
    } catch (error) {
      setSignOutError(messageFor(error))
    } finally {
      setSigningOut(false)
    }
  }

  if (loadError) {
    return (
      <main className="auth-shell">
        <div className="auth-card">
          <Brand />
          <h1>Unable to connect</h1>
          <p className="error" role="alert">{loadError}</p>
          <button className="button" onClick={() => window.location.reload()}>Retry</button>
        </div>
      </main>
    )
  }
  if (!session) return <main className="auth-shell"><p role="status">Opening Pin &amp; Frame…</p></main>
  if (!session.authenticated) return <SignIn onSignIn={replaceSession} notice={sessionNotice} />

  return (
    <div className="app-shell" onClick={openPage}>
      <a className="skip-link" href="#app-content">Skip to content</a>
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand-link" href="?view=archive"><Brand /></a>
          <nav className="site-nav" aria-label="Main navigation">
            <a href="?view=archive" aria-current={view === 'archive' ? 'page' : undefined}><Map size={17} aria-hidden="true" />Archive</a>
            <a href="?view=trips" aria-current={view === 'trips' ? 'page' : undefined}><NotebookTabs size={17} aria-hidden="true" />Trips</a>
            <a href="?view=imports" aria-current={view === 'imports' ? 'page' : undefined}><Upload size={17} aria-hidden="true" />Imports</a>
          </nav>
          <button className="button quiet sign-out" onClick={signOut} disabled={signingOut}><LogOut size={17} aria-hidden="true" />Sign out</button>
        </div>
      </header>
      <main className="page" id="app-content" tabIndex={-1}>
        {signOutError && <p className="error" role="alert">{signOutError}</p>}
        {view === 'trips' && <TripsPage params={params} change={change} />}
        {view === 'imports' && <ImportsPage params={params} change={change} />}
        {view === 'archive' && <ArchivePage params={params} change={change} />}
      </main>
    </div>
  )
}
