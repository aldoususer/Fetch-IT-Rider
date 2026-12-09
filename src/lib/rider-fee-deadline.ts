export type RiderFeeCharge = { amountCents: number; startedAt: Date | null };

export function riderFeeDeadline(charges: RiderFeeCharge[], paidCents: number, now = new Date()) {
  const dated = charges.filter((charge): charge is RiderFeeCharge & { startedAt: Date } => charge.startedAt !== null)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  let credit = Math.max(0, paidCents);
  for (const charge of dated) {
    if (credit >= charge.amountCents) {
      credit -= charge.amountCents;
      continue;
    }
    const day = 24 * 60 * 60 * 1000;
    const dueAt = new Date(charge.startedAt.getTime() + 2 * day);
    const graceEndsAt = new Date(dueAt.getTime() + day);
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
