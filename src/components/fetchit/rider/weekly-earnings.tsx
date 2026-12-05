'use client';

import { useState } from 'react';

export type DailyEarnings = { date: string; earned: number };

const dayLabel = new Intl.DateTimeFormat('en-PH', { weekday: 'short', timeZone: 'Asia/Manila' });
const fullLabel = new Intl.DateTimeFormat('en-PH', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export function WeeklyEarnings({ days }: { days: DailyEarnings[] }) {
  const [selectedDate, setSelectedDate] = useState('');
  const today = days.at(-1);
  const selected = days.find(day => day.date === selectedDate);
  if (!today) return null;
  const date = (value: string) => new Date(`${value}T12:00:00+08:00`);
  const maximum = Math.max(1, ...days.map(day => day.earned));

  return <section className="rd-weekly-earnings" aria-labelledby="rider-earnings-week">
    <div className="rd-section-title"><h2 id="rider-earnings-week">Weekly earnings</h2><span>Last 7 days · PH time</span></div>
    <div className="rd-weekly-total" aria-live="polite">
      {selected && selected.date !== today.date && <><span>{fullLabel.format(date(selected.date))}</span><strong>{pesos.format(selected.earned)}</strong></>}
    </div>
    <div className="rd-weekly-chart" aria-label="Daily earnings after Fetch-It fees">
      {days.map(day => <button key={day.date} type="button" aria-pressed={day.date === (selected ?? today).date}
        aria-label={`${fullLabel.format(date(day.date))}, ${pesos.format(day.earned)}`}
        onClick={() => setSelectedDate(day.date)}>
        <span className="rd-weekly-track" aria-hidden="true"><span style={{ height: `${Math.max(0, day.earned) * 100 / maximum}%` }} /></span>
        <span>{dayLabel.format(date(day.date))}</span>
      </button>)}
    </div>
    <p>Confirmed cash bookings after Fetch-It fees</p>
  </section>;
}
