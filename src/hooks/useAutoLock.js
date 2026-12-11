import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from '../store';

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

/**
 * Locks the app
 *  - after `minutes` without user activity (0 / falsy = never), also when the
 *    app comes back to the foreground after that time
 *  - immediately when the computer is locked or goes to sleep (Electron)
 */
export function useAutoLock(minutes, active, lock) {
  useEffect(() => {
    if (!active) return undefined;

    const unsubscribeSystem = window.electronAPI?.onLockRequest?.(() => lock());
    if (!minutes) return () => unsubscribeSystem?.();

    const limit = minutes * 60 * 1000;
    let lastActivity = Date.now();
    const bump = () => { lastActivity = Date.now(); };
    const checkIdle = () => {
      if (Date.now() - lastActivity >= limit) lock();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkIdle();
    };

    ACTIVITY_EVENTS.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(checkIdle, 15000);

    return () => {
      ACTIVITY_EVENTS.forEach((ev) => window.removeEventListener(ev, bump));
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(timer);
      unsubscribeSystem?.();
    };
  }, [minutes, active, lock]);
}

/** true once the saved data has been loaded from disk */
const subscribeHydration = (callback) => useStore.persist.onFinishHydration(callback);
const getHydrated = () => useStore.persist.hasHydrated();

export function useHydrated() {
  return useSyncExternalStore(subscribeHydration, getHydrated, getHydrated);
}
