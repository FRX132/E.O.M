import { useEffect, useState } from 'react';
import { toLocalDateStr } from '../services/dateUtils';

// Current date that only changes (and re-renders) when the calendar day changes.
export function useToday() {
  const [today, setToday] = useState(() => new Date());

  useEffect(() => {
    const check = () => {
      const now = new Date();
      setToday((prev) => (toLocalDateStr(prev) === toLocalDateStr(now) ? prev : now));
    };
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return today;
}
