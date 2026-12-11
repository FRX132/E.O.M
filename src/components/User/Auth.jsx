import React, { useEffect, useState } from 'react';
import { useStore } from '../../store';
import {
  MIN_APP_PASSWORD_LENGTH,
  createAppLockHash,
  verifyAppPassword,
  getLockoutRemaining,
  registerFailedAttempt,
  resetFailedAttempts,
  formatWait
} from '../../services/appLock';
import { disableStorageWrites, closeStorage } from '../../services/persistentStorage';
import '../Styles/Auth.css';

const FingerprintIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M12 11c0 3.5-.5 6.5-2 9" />
    <path d="M8.5 7.5A5 5 0 0 1 17 11c0 2.5-.2 4.8-.8 7" />
    <path d="M5.5 9a8 8 0 0 1 14.4 1.5c.2 1.6.1 3.4-.2 5" />
    <path d="M7 12c0 2.3-.4 4.4-1.3 6" />
    <path d="M14.5 12c0 3-.5 5.7-1.6 8" />
  </svg>
);

const LogoIcon = () => (
  <svg width="26" height="26" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M4 11H2v3h2zm5-4H7v7h2zm5-5v12h-2V2zm-2-1a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1zM6 7a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zm-5 4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1z" />
  </svg>
);

// Remove all local data and start fresh (used when the password is forgotten).
const resetEverything = async () => {
  disableStorageWrites();
  await closeStorage();
  try { localStorage.clear(); } catch { /* ignore */ }
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase('eom_db');
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  window.location.reload();
};

const Auth = () => {
  const profile = useStore((s) => s.profile);
  const appLockHash = useStore((s) => s.appLockHash);
  const appLockSettings = useStore((s) => s.appLockSettings) || {};
  const register = useStore((s) => s.register);
  const unlockApp = useStore((s) => s.unlockApp);
  const setAppLockHash = useStore((s) => s.setAppLockHash);
  const theme = useStore((s) => s.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);

  const hasPassword = Boolean(appLockHash || profile.password);
  const hasAccount = Boolean(hasPassword || profile.username);
  // unlock | forgot | reset-password | register
  // An account without any password (e.g. restored from a cloud sync, which never
  // carries the lock hash) cannot be unlocked -> ask for a new password instead.
  const [view, setView] = useState(!hasAccount ? 'register' : hasPassword ? 'unlock' : 'reset-password');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [form, setForm] = useState({ name: '', age: '', weight: '', height: '', education: '' });
  const [touchIdReady, setTouchIdReady] = useState(false);
  const [waitMs, setWaitMs] = useState(getLockoutRemaining());

  const touchIdEnabled = appLockSettings.touchId !== false;

  // Is Touch ID available (Electron on a Mac with a sensor)?
  useEffect(() => {
    let cancelled = false;
    if (window.electronAPI?.touchIdAvailable) {
      window.electronAPI.touchIdAvailable().then((ok) => { if (!cancelled) setTouchIdReady(!!ok); }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (waitMs <= 0) return undefined;
    const t = setInterval(() => setWaitMs(getLockoutRemaining()), 1000);
    return () => clearInterval(t);
  }, [waitMs]);

  const resetFields = () => {
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (getLockoutRemaining() > 0) {
      setWaitMs(getLockoutRemaining());
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setBusy(true);
    try {
      const result = await verifyAppPassword(password, { appLockHash, legacyPassword: profile.password });
      if (result.ok) {
        if (result.newHash) setAppLockHash(result.newHash); // upgrade from plaintext
        resetFailedAttempts();
        setPassword('');
        unlockApp();
      } else {
        const r = registerFailedAttempt();
        setPassword('');
        if (r.lockedForMs > 0) {
          setWaitMs(r.lockedForMs);
          setError('');
        } else {
          setError(`Wrong password. ${r.remainingAttempts} ${r.remainingAttempts === 1 ? 'attempt' : 'attempts'} left before a short wait.`);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTouchId = async () => {
    setError('');
    const ok = await window.electronAPI.promptTouchId('unlock E.O.M');
    if (ok) {
      resetFailedAttempts();
      unlockApp();
    }
  };

  const handleTouchIdReset = async () => {
    setError('');
    const ok = await window.electronAPI.promptTouchId('reset your E.O.M password');
    if (ok) {
      resetFields();
      setView('reset-password');
    } else {
      setError('Touch ID was not confirmed.');
    }
  };

  const validateNewPassword = () => {
    if (newPassword.length < MIN_APP_PASSWORD_LENGTH) {
      return `Use at least ${MIN_APP_PASSWORD_LENGTH} characters.`;
    }
    if (newPassword !== confirmPassword) return 'The passwords do not match.';
    return '';
  };

  const handleSetNewPassword = async (e) => {
    e.preventDefault();
    const problem = validateNewPassword();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      setAppLockHash(await createAppLockHash(newPassword));
      resetFailedAttempts();
      resetFields();
      unlockApp();
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    const { name, age, weight, height, education } = form;
    if (!name.trim() || !age || !weight || !height || !education.trim()) {
      setError('Please fill in all fields.');
      return;
    }
    const problem = validateNewPassword();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const hash = await createAppLockHash(newPassword);
      resetFailedAttempts();
      register({ username: name.trim(), age, weight, height, education: education.trim() }, hash);
    } finally {
      setBusy(false);
    }
  };

  const handleResetApp = () => {
    if (!window.confirm('Reset E.O.M? This permanently deletes all data stored in this app on this device.')) return;
    if (!window.confirm('Last check: everything will be deleted. You can restore a backup file afterwards in Settings. Continue?')) return;
    resetEverything();
  };

  const initial = (profile.username || 'E').charAt(0).toUpperCase();
  const lockedOut = waitMs > 0;

  return (
    <div className="lock-screen">
      <button
        type="button"
        className="lock-theme-toggle"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>

      <main className={`lock-card ${view === 'register' ? 'lock-card--wide' : ''}`}>
        {view === 'unlock' && (
          <>
            <div className="lock-avatar" aria-hidden="true">
              {profile.profilePicture ? <img src={profile.profilePicture} alt="" /> : initial}
            </div>
            <h1 className="lock-title">{profile.username ? `Hi ${profile.username}` : 'E.O.M is locked'}</h1>
            <p className="lock-subtitle">Enter your password to unlock.</p>

            <form className="lock-form" onSubmit={handleUnlock}>
              <label className="lock-label" htmlFor="lock-password">Password</label>
              <input
                id="lock-password"
                className="lock-input"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
                disabled={lockedOut || busy}
              />
              {lockedOut && (
                <p className="lock-message lock-message--warn" role="status">
                  Too many wrong attempts. Try again in {formatWait(waitMs)}.
                </p>
              )}
              {error && <p className="lock-message lock-message--error" role="alert">{error}</p>}
              <button type="submit" className="lock-button" disabled={lockedOut || busy}>
                {busy ? 'Checking…' : 'Unlock'}
              </button>
            </form>

            {touchIdReady && touchIdEnabled && (
              <button type="button" className="lock-button lock-button--secondary" onClick={handleTouchId}>
                <FingerprintIcon /> Unlock with Touch ID
              </button>
            )}

            <button type="button" className="lock-link" onClick={() => { resetFields(); setView('forgot'); }}>
              Forgot password?
            </button>
          </>
        )}

        {view === 'forgot' && (
          <>
            <h1 className="lock-title">Forgot your password?</h1>
            <p className="lock-text">
              Your password is not stored anywhere in readable form, so it cannot be shown or sent to you.
            </p>
            {touchIdReady ? (
              <>
                <p className="lock-text">Confirm with Touch ID to set a new password. Your data stays as it is.</p>
                {error && <p className="lock-message lock-message--error" role="alert">{error}</p>}
                <button type="button" className="lock-button" onClick={handleTouchIdReset}>
                  <FingerprintIcon /> Set new password with Touch ID
                </button>
              </>
            ) : (
              <p className="lock-text">
                Without the password, the only option is to reset E.O.M on this device and restore a backup
                file afterwards (Settings → Backup &amp; Sync).
              </p>
            )}
            <button type="button" className="lock-button lock-button--danger" onClick={handleResetApp}>
              Reset E.O.M and delete all data
            </button>
            <button type="button" className="lock-link" onClick={() => { resetFields(); setView('unlock'); }}>
              Back to unlock
            </button>
          </>
        )}

        {view === 'reset-password' && (
          <>
            <h1 className="lock-title">{hasPassword ? 'Set a new password' : 'Set a password'}</h1>
            {!hasPassword && (
              <p className="lock-subtitle">This device has no app password yet. Choose one to lock E.O.M.</p>
            )}
            <form className="lock-form" onSubmit={handleSetNewPassword}>
              <label className="lock-label" htmlFor="new-password">New password</label>
              <input id="new-password" className="lock-input" type="password" autoComplete="new-password" autoFocus
                value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setError(''); }} />
              <label className="lock-label" htmlFor="confirm-password">Repeat password</label>
              <input id="confirm-password" className="lock-input" type="password" autoComplete="new-password"
                value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }} />
              {error && <p className="lock-message lock-message--error" role="alert">{error}</p>}
              <button type="submit" className="lock-button" disabled={busy}>{busy ? 'Saving…' : 'Save and unlock'}</button>
            </form>
          </>
        )}

        {view === 'register' && (
          <>
            <div className="lock-logo"><LogoIcon /></div>
            <h1 className="lock-title">Set up E.O.M</h1>
            <p className="lock-subtitle">Your data stays on this device. The password locks the app.</p>

            <form className="lock-form" onSubmit={handleRegister}>
              <label className="lock-label" htmlFor="reg-name">Name</label>
              <input id="reg-name" className="lock-input" type="text" autoComplete="nickname" autoFocus
                placeholder="e.g. Creator" value={form.name}
                onChange={(e) => { setForm({ ...form, name: e.target.value }); setError(''); }} />

              <div className="lock-row">
                <div>
                  <label className="lock-label" htmlFor="reg-age">Age</label>
                  <input id="reg-age" className="lock-input" type="number" inputMode="numeric" placeholder="25"
                    value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} />
                </div>
                <div>
                  <label className="lock-label" htmlFor="reg-weight">Weight (kg)</label>
                  <input id="reg-weight" className="lock-input" type="number" inputMode="decimal" placeholder="70"
                    value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
                </div>
                <div>
                  <label className="lock-label" htmlFor="reg-height">Height (cm)</label>
                  <input id="reg-height" className="lock-input" type="number" inputMode="numeric" placeholder="180"
                    value={form.height} onChange={(e) => setForm({ ...form, height: e.target.value })} />
                </div>
              </div>

              <label className="lock-label" htmlFor="reg-education">Education / title</label>
              <input id="reg-education" className="lock-input" type="text" placeholder="e.g. BSc Computer Science"
                value={form.education} onChange={(e) => setForm({ ...form, education: e.target.value })} />

              <div className="lock-row lock-row--two">
                <div>
                  <label className="lock-label" htmlFor="reg-password">Password</label>
                  <input id="reg-password" className="lock-input" type="password" autoComplete="new-password"
                    value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setError(''); }} />
                </div>
                <div>
                  <label className="lock-label" htmlFor="reg-confirm">Repeat password</label>
                  <input id="reg-confirm" className="lock-input" type="password" autoComplete="new-password"
                    value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }} />
                </div>
              </div>
              <p className="lock-hint">At least {MIN_APP_PASSWORD_LENGTH} characters. There is no way to recover a forgotten password.</p>

              {error && <p className="lock-message lock-message--error" role="alert">{error}</p>}
              <button type="submit" className="lock-button" disabled={busy}>{busy ? 'Setting up…' : 'Create and open E.O.M'}</button>
            </form>
          </>
        )}
      </main>
    </div>
  );
};

export default Auth;
