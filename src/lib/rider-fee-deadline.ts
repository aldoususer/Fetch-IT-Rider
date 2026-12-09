export type RiderFeeCharge = { amountCents: number; startedAt: Date | null };

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_AFTER_MS = 2 * DAY_MS;
export const RIDER_FEE_PAUSE_AFTER_MS = DUE_AFTER_MS + DAY_MS;

export function riderFeeDeadline(charges: RiderFeeCharge[], paidCents: number, now = new Date()) {
  const dated = charges.filter((charge): charge is RiderFeeCharge & { startedAt: Date } => charge.startedAt !== null)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  let credit = Math.max(0, paidCents);
  for (const charge of dated) {
    if (credit >= charge.amountCents) {
      credit -= charge.amountCents;
      continue;
    }
    const dueAt = new Date(charge.startedAt.getTime() + DUE_AFTER_MS);
    const graceEndsAt = new Date(charge.startedAt.getTime() + RIDER_FEE_PAUSE_AFTER_MS);
    const status = now < dueAt ? "due" : now < graceEndsAt ? "grace" : "overdue";
    return { dueAt: dueAt.toISOString(), graceEndsAt: graceEndsAt.toISOString(), status } as const;
  }
  return null;
}

export type RiderFeeDeadline = NonNullable<ReturnType<typeof riderFeeDeadline>>;

const phTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });
export function formatFeeDeadline(date: string) {
  return `${phTime.format(new Date(date))} PH time`;
}
