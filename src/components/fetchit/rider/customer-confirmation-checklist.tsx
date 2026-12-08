import type { RiderJob } from '@/lib/rider-workspace';

export function CustomerConfirmationChecklist({ job, label }: { job: RiderJob; label: string }) {
  return <section className="rd-confirmations" aria-label="Next action">
    <p className="font-semibold" role="status">{label}</p>
    <div className="rd-confirmation-links">
      {job.customer?.phone && <a href={`tel:${job.customer.phone}`}>Call passenger</a>}
      <a href={`mailto:fetchitsupport@gmail.com?subject=${encodeURIComponent(`Ride confirmation help · ${job.refCode}`)}`}>Get help</a>
    </div>
  </section>;
}
