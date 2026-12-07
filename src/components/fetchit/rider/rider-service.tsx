import { CarFront, Package } from "lucide-react";
import "./rider-service.css";

const services = {
  DELIVERY: { label: "Delivery", Icon: Package },
  RIDE: { label: "Passenger ride", Icon: CarFront },
};

export function riderServiceForReference(reference: string) {
  if (reference.startsWith("FIT-")) return "DELIVERY";
  if (reference.startsWith("RIDE-")) return "RIDE";
}

export function RiderServiceBadge({ type, plural = false }: { type?: string; plural?: boolean }) {
  if (type !== "DELIVERY" && type !== "RIDE") return null;

  const { label, Icon } = services[type];
  return (
    <span className="rd-service-badge" data-service={type}>
      <Icon size={14} aria-hidden="true" />
      {plural && type === "RIDE" ? "Passenger rides" : label}
    </span>
  );
}
