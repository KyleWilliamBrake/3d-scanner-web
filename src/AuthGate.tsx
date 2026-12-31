import { useEffect, useState, type ReactNode } from 'react'
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import { firebaseAuth } from './firebase'

type AuthGateProps = {
  children: (user: User, onSignOut: () => void) => ReactNode
}

function getAuthErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    switch (error.code) {
      case 'auth/email-already-in-use':
        return 'An account already exists for this email. Sign in instead.'
      case 'auth/invalid-credential':
        return 'The email or password is incorrect.'
      case 'auth/invalid-email':
        return 'Enter a valid email address.'
      case 'auth/popup-closed-by-user':
        return 'Google sign-in was cancelled.'
      case 'auth/popup-blocked':
        return 'Your browser blocked the Google sign-in window. Allow pop-ups and try again.'
      case 'auth/weak-password':
        return 'Choose a password with at least 6 characters.'
      case 'auth/too-many-requests':
        return 'Too many attempts. Wait a little while and try again.'
      case 'auth/unauthorized-domain':
        return 'This site domain is not authorized in your Firebase Authentication settings.'
    }
  }

  return error instanceof Error ? error.message : 'Authentication failed. Please try again.'
}

function AuthScreen({ setupError }: { setupError?: string }) {
  const [mode, setMode] = useState<'sign-in' | 'create-account'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function submitEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!firebaseAuth) return

    setError('')
    setIsSubmitting(true)
    try {
      if (mode === 'create-account') {
        await createUserWithEmailAndPassword(firebaseAuth, email, password)
      } else {
        await signInWithEmailAndPassword(firebaseAuth, email, password)
      }
    } catch (authError) {
      setError(getAuthErrorMessage(authError))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function signInWithGoogle() {
    if (!firebaseAuth) return

    setError('')
    setIsSubmitting(true)
    try {
      await signInWithPopup(firebaseAuth, new GoogleAuthProvider())
    } catch (authError) {
      setError(getAuthErrorMessage(authError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="AuthPage">
      <section className="AuthCard">
        <p className="AuthEyebrow">3D Scanner</p>
        <h1>{mode === 'sign-in' ? 'Welcome back' : 'Create your account'}</h1>
        <p className="AuthDescription">
          {mode === 'sign-in'
            ? 'Sign in to continue to your scanner workspace.'
            : 'Create an account to start using your scanner workspace.'}
        </p>
        {setupError ? (
          <div className="AuthMessage" role="alert">{setupError}</div>
        ) : (
          <>
            <button
              className="AuthGoogleButton"
              type="button"
              onClick={signInWithGoogle}
              disabled={isSubmitting}
            >
              Continue with Google
            </button>
            <div className="AuthDivider"><span>or continue with email</span></div>
            <form className="AuthForm" onSubmit={submitEmail}>
              <label htmlFor="auth-email">Email</label>
              <input
                autoComplete="email"
                id="auth-email"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
              <label htmlFor="auth-password">Password</label>
              <input
                autoComplete={mode === 'create-account' ? 'new-password' : 'current-password'}
                id="auth-password"
                minLength={6}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
              {error && <div className="AuthMessage" role="alert">{error}</div>}
              <button className="AuthSubmitButton" type="submit" disabled={isSubmitting}>
                {isSubmitting
                  ? 'Please wait...'
                  : mode === 'sign-in'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>
            <p className="AuthModeSwitch">
              {mode === 'sign-in' ? 'New to 3D Scanner?' : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setMode(mode === 'sign-in' ? 'create-account' : 'sign-in')
                }}
              >
                {mode === 'sign-in' ? 'Create an account' : 'Sign in'}
              </button>
            </p>
          </>
        )}
      </section>
    </main>
  )
}

export default function AuthGate({ children }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(() => firebaseAuth !== null)
  const [signOutError, setSignOutError] = useState('')

  useEffect(() => {
    if (!firebaseAuth) {
      return
    }

    return onAuthStateChanged(firebaseAuth, (nextUser) => {
      setUser(nextUser)
      setIsLoading(false)
    }, (error) => {
      setSignOutError(getAuthErrorMessage(error))
      setIsLoading(false)
    })
  }, [])

  async function handleSignOut() {
    if (!firebaseAuth) return
    setSignOutError('')
    try {
      await signOut(firebaseAuth)
    } catch (error) {
      setSignOutError(getAuthErrorMessage(error))
    }
  }

  if (!firebaseAuth) {
    return (
      <AuthScreen setupError="Firebase is not configured. Add the required VITE_FIREBASE_* values from your Firebase web app to .env.local, then restart the dev server." />
    )
  }

  if (isLoading) {
    return <main className="AuthPage"><p className="AuthLoading">Loading your account...</p></main>
  }

  if (!user) {
    return <AuthScreen />
  }

  return (
    <>
      {signOutError && <div className="AuthSessionError" role="alert">{signOutError}</div>}
      {children(user, () => { void handleSignOut() })}
    </>
  )
}
