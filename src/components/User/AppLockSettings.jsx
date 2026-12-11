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

const AUTO_LOCK_OPTIONS = [
  { value: 5, label: 'After 5 minutes' },
  { value: 15, label: 'After 15 minutes' },
  { value: 30, label: 'After 30 minutes' },
  { value: 60, label: 'After 1 hour' },
  { value: 0, label: 'Never (only when the computer locks)' }
];

const messageStyle = (ok) => ({
  fontSize: '0.8rem',
  margin: '4px 0 0',
  color: ok ? 'var(--green-text)' : 'var(--red-text)'
});

/** App lock settings: change password, auto-lock delay, Touch ID, lock now. */
export default function AppLockSettings() {
  const profile = useStore((s) => s.profile);
  const appLockHash = useStore((s) => s.appLockHash);
  const appLockSettings = useStore((s) => s.appLockSettings) || {};
  const setAppLockHash = useStore((s) => s.setAppLockHash);
  const setAppLockSettings = useStore((s) => s.setAppLockSettings);
  const lockApp = useStore((s) => s.lockApp);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { ok, text }
  const [touchIdReady, setTouchIdReady] = useState(false);

  const hasPassword = Boolean(appLockHash || profile.password);
  const autoLockMinutes = appLockSettings.autoLockMinutes ?? 30;

  useEffect(() => {
    let cancelled = false;
    if (window.electronAPI?.touchIdAvailable) {
      window.electronAPI.touchIdAvailable().then((ok) => { if (!cancelled) setTouchIdReady(!!ok); }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, []);

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setMessage(null);
    const wait = getLockoutRemaining();
    if (wait > 0) {
      setMessage({ ok: false, text: `Too many wrong attempts. Try again in ${formatWait(wait)}.` });
      return;
    }
    if (next.length < MIN_APP_PASSWORD_LENGTH) {
      setMessage({ ok: false, text: `The new password needs at least ${MIN_APP_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (next !== confirm) {
      setMessage({ ok: false, text: 'The new passwords do not match.' });
      return;
    }
    setBusy(true);
    try {
      if (hasPassword) {
        const check = await verifyAppPassword(current, { appLockHash, legacyPassword: profile.password });
        if (!check.ok) {
          const r = registerFailedAttempt();
          setCurrent('');
          setMessage({
            ok: false,
            text: r.lockedForMs > 0
              ? `Current password is wrong. Try again in ${formatWait(r.lockedForMs)}.`
              : 'Current password is wrong.'
          });
          return;
        }
      }
      setAppLockHash(await createAppLockHash(next));
      resetFailedAttempts();
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage({ ok: true, text: 'Password changed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-group" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <label className="form-label" htmlFor="applock-current">
          {hasPassword ? 'Change app password' : 'Set app password'}
        </label>
        {hasPassword && (
          <input
            id="applock-current"
            type="password"
            className="notion-input"
            autoComplete="current-password"
            placeholder="Current password"
            value={current}
            onChange={(e) => { setCurrent(e.target.value); setMessage(null); }}
          />
        )}
        <input
          type="password"
          className="notion-input"
          autoComplete="new-password"
          placeholder={`New password (min. ${MIN_APP_PASSWORD_LENGTH} characters)`}
          aria-label="New password"
          value={next}
          onChange={(e) => { setNext(e.target.value); setMessage(null); }}
        />
        <input
          type="password"
          className="notion-input"
          autoComplete="new-password"
          placeholder="Repeat new password"
          aria-label="Repeat new password"
          value={confirm}
          onChange={(e) => { setConfirm(e.target.value); setMessage(null); }}
        />
        {message && <p role={message.ok ? 'status' : 'alert'} style={messageStyle(message.ok)}>{message.text}</p>}
        <button type="submit" className="notion-button" disabled={busy || !next} style={{ alignSelf: 'flex-start' }}>
          {busy ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
        </button>
      </form>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label className="form-label" htmlFor="applock-auto">Lock automatically</label>
        <select
          id="applock-auto"
          className="notion-input"
          value={autoLockMinutes}
          onChange={(e) => setAppLockSettings({ autoLockMinutes: Number(e.target.value) })}
        >
          {AUTO_LOCK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          Counts time without mouse or keyboard input. E.O.M always locks when your computer locks or sleeps.
        </span>
      </div>

      {touchIdReady && (
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={appLockSettings.touchId !== false}
            onChange={(e) => setAppLockSettings({ touchId: e.target.checked })}
          />
          Unlock with Touch ID
        </label>
      )}

      <button type="button" className="notion-button" onClick={lockApp} style={{ alignSelf: 'flex-start' }}>
        🔒 Lock now
      </button>
    </div>
  );
}
