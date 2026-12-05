'use client';

import { useRef, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export type RiderHistoryFilters = { status: string; date: string };
export const EMPTY_HISTORY_FILTERS: RiderHistoryFilters = { status: 'ALL', date: '' };

export function HistoryFilters({ query, filters, onQuery, onApply }: {
  query: string;
  filters: RiderHistoryFilters;
  onQuery: (value: string) => void;
  onApply: (value: RiderHistoryFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftStatus, setDraftStatus] = useState(filters.status);
  const title = useRef<HTMLHeadingElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const { date, status } = filters;
  const count = Number(status !== 'ALL') + Number(!!date);
  const labels = [
    status === 'DELIVERED' ? 'Completed' : status === 'CANCELLED' ? 'Cancelled' : '',
    date ? new Date(`${date}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : '',
  ].filter(Boolean);

  return <div className="rd-history-tools">
    <div className="rd-search"><Search size={18} aria-hidden="true"/><label className="sr-only" htmlFor="rider-history-search">Search booking history</label><input id="rider-history-search" type="search" placeholder="Search reference or address" value={query} onChange={event => onQuery(event.target.value)}/></div>
    <Dialog open={open} onOpenChange={value => {
      if (value) {
        setDraftStatus(status);
        if (dateField.current) dateField.current.value = date;
      }
      setOpen(value);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-12"><SlidersHorizontal size={18} aria-hidden="true"/>Filters{count ? ` · ${count}` : ''}</Button>
      </DialogTrigger>
      <DialogContent fullScreenOnMobile className="rd-filter-sheet" onOpenAutoFocus={event => {
        event.preventDefault();
        title.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>Filter booking history</DialogTitle>
          <DialogDescription className="sr-only">Filter by booking status or date.</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => {
          event.preventDefault();
          onApply({ status: draftStatus, date: dateField.current?.value ?? '' });
          setOpen(false);
        }}>
          <div className="rd-history-fields">
            <label>Status<select value={draftStatus} onChange={event => setDraftStatus(event.target.value)}><option value="ALL">All bookings</option><option value="DELIVERED">Completed</option><option value="CANCELLED">Cancelled</option></select></label>
            <label>Date<input ref={dateField} type="date" defaultValue={date}/></label>
          </div>
          <div className="rd-filter-actions">
            <Button type="button" variant="outline" onClick={() => {
              setDraftStatus(EMPTY_HISTORY_FILTERS.status);
              if (dateField.current) dateField.current.value = '';
            }}>Reset</Button>
            <Button type="submit">Apply filters</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    {!!labels.length && <p className="rd-help w-full" role="status">{labels.join(' · ')}</p>}
  </div>;
}
