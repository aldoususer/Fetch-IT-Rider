// Immutable seed IDs, never an email suffix or a client-supplied role.
const batch = 'demo_activity_rider_qa_20261213_v1_';
const qaCustomer = batch + 'reward2';
const qaRiders = [
  'car21', 'car22', 'car23', 'car24', 'car25', 'car26',
  'moto21', 'moto22', 'moto23', 'tri21', 'tri22', 'tri23', 'low2',
].map(code => batch + code);

export function isQaRider(id: string) {
  return qaRiders.includes(id);
}

export function sameDispatchGroup(customerId: string, riderId: string) {
  return (customerId === qaCustomer) === isQaRider(riderId);
}

// Compose under AND to preserve exclusions and pagination by rider ID.
export function riderGroup(customerId: string) {
  return { id: customerId === qaCustomer ? { in: qaRiders } : { notIn: qaRiders } };
}

export function customerGroup(riderId: string) {
  return { customerId: isQaRider(riderId) ? qaCustomer : { not: qaCustomer } };
}

export function allowsLocation(userId: string, fix: unknown) {
  const marker = (fix as { simulatedFor?: unknown } | null)?.simulatedFor;
  return marker === undefined || (isQaRider(userId) && marker === userId);
}
