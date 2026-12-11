import React, { useEffect, useState } from 'react';

// Owns the one-second tick so only the clock re-renders, not the whole page.
export default function LiveClock({ clockStyle }) {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hours = time.getHours().toString().padStart(2, '0');
  const minutes = time.getMinutes().toString().padStart(2, '0');
  const seconds = time.getSeconds().toString().padStart(2, '0');
  const hours12 = (time.getHours() % 12 || 12).toString().padStart(2, '0');
  const ampm = time.getHours() >= 12 ? 'PM' : 'AM';
  const displayHours = clockStyle === 2 ? hours12 : hours;
  const dateStr = time.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <>
      <div className="time-display" style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center' }}>
        {displayHours}<span className="colon">:</span>{minutes}
        {clockStyle === 0 && <><span className="colon">:</span>{seconds}</>}
        {clockStyle === 2 && <span style={{ fontSize: '0.4em', marginLeft: '8px', opacity: 0.8 }}>{ampm}</span>}
      </div>
      <div className="date-display">{dateStr}</div>
    </>
  );
}
