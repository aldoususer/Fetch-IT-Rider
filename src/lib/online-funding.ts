// The settled net is authoritative. A voucher cannot fund more than that net.
type Money = { toString(): string } | null | undefined;
export function onlineFunding(earnings: Money, discount: Money) {
  const cents = (amount: Money) => Math.max(0, Math.round(Number(amount ?? 0) * 100));
  const total = cents(earnings);
  const reward = Math.min(total, cents(discount));
  return { onlineCents: total - reward, rewardCents: reward };
}
