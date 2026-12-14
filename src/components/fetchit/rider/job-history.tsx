"use client";
import { useState } from 'react';
import { riderEarningsForBooking } from '@/lib/fare-policy';
import { statusLabel } from '@/lib/constants';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { formatJobTime, historyJobTime, type RiderJob } from '@/lib/rider-workspace';
import { PaymentCard } from '../shared/payment-card';
import { StatusBadge } from '../shared/status-badge';
import { JobRouteMap } from './job-route-map';
import { RiderServiceBadge } from './rider-service';
import { Button } from '@/components/ui/button';

export function JobHistoryRow({ job, onOpen }: { job: RiderJob; onOpen: () => void }) {
  const time = historyJobTime(job);
  const type = job.type === 'RIDE' ? 'RIDE' : 'DELIVERY';
  return <button className="rd-history-row" data-service={type} data-outcome={job.status} onClick={onOpen} aria-label={`View booking summary ${job.refCode}, ${type === 'RIDE' ? 'passenger ride' : 'delivery'}, ${statusLabel(job.status, type)}`}>
    <span className="rd-history-copy"><RiderServiceBadge type={type}/><strong>{job.dropoffLabel}</strong><span className="rd-history-meta"><StatusBadge status={job.status} type={type}/><span>{time.label === 'Booked' ? 'Booked ' : ''}{formatJobTime(time.value)} · PH time</span></span></span>
    <span className="rd-history-fare">{job.status === 'CANCELLED' && <small>Quoted</small>}₱{riderEarningsForBooking(job).toFixed(2)}<ArrowUpRight size={16} aria-hidden="true"/></span>
  </button>;
}

export function JobHistorySummary({ job, offline = false, onEarnings }: { job: RiderJob; offline?: boolean; onBack?: () => void; onEarnings?: () => void }) {
  const [routeOpen, setRouteOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const time = historyJobTime(job);
  return <div className="rd-history-summary rd-flow-body" data-service={job.type}>
    <section className="rd-receipt-heading">
      <span>{job.status === 'CANCELLED' ? 'Quoted fare' : 'You earned'}</span>
      <strong>₱{riderEarningsForBooking(job).toFixed(2)}</strong>
      <time dateTime={time.value}>{time.label === 'Booked' ? 'Booked ' : ''}{formatJobTime(time.value)} · PH time</time>
    </section>
    <section className="rd-receipt-route" aria-label="Booking route">
      <dl className="rd-itinerary"><div><dt>Pickup</dt><dd>{job.pickupLabel}</dd></div><div><dt>Drop-off</dt><dd>{job.dropoffLabel}</dd></div></dl>
      <div className="rd-receipt-facts"><span>{job.type === 'RIDE' ? `${job.passengers ?? 1} ${(job.passengers ?? 1) === 1 ? 'passenger' : 'passengers'}` : `${job.cargoWeightKg} kg cargo`}</span><span>{job.distanceKm} km</span></div>
      <details className="rd-details" onToggle={event => setRouteOpen(event.currentTarget.open)}><summary>View route map<ChevronDown size={16} aria-hidden="true"/></summary>{routeOpen && <JobRouteMap pickup={{lat:job.pickupLat,lng:job.pickupLng}} dropoff={{lat:job.dropoffLat,lng:job.dropoffLng}} navigation="none"/>}</details>
    </section>
    <details className="rd-details" onToggle={event => setPaymentOpen(event.currentTarget.open)}><summary>Payment details<ChevronDown size={16} aria-hidden="true"/></summary>{paymentOpen && <PaymentCard embedded bookingId={job.id} role="RIDER" summaryOnly readOnly={offline}/>}</details>
    <div className="rd-receipt-actions">
      {job.status === 'DELIVERED' && onEarnings && <Button variant="outline" className="min-h-12" onClick={onEarnings}>View earnings</Button>}
      <a href={`mailto:fetchitsupport@gmail.com?subject=${encodeURIComponent(`Booking review · ${job.refCode}`)}`}>Get booking help</a>
    </div>
  </div>;
}
