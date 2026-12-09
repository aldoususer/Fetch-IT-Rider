"use client";

import data from "@/lib/rider-coverage-data.json";

const options = data.areas.map(({ id, name }) => ({ id, name }));

export function RiderCoverageSummary({ selected, showContact = false }: { selected: string[]; showContact?: boolean }) {
  const names = options.filter(area => selected.includes(area.id)).map(area => area.name);
  return <div className="space-y-1">
    <h3 className="text-sm font-semibold">Service coverage</h3>
    <p className="text-sm">{names.join(", ")}</p>
    {showContact && <p className="text-sm text-muted-foreground">Contact a Fetch-It admin to change your coverage.</p>}
  </div>;
}

export function RiderCoveragePicker({ selected, disabled, onChange }: {
  selected: string[];
  disabled?: boolean;
  onChange: (selected: string[]) => void;
}) {
  const names = options.filter(area => selected.includes(area.id)).map(area => area.name);
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <legend className="font-semibold">Service coverage</legend>
    <p className="text-sm text-muted-foreground">Get offers for bookings with a pickup or drop-off in any area you select.</p>
    <details className="rounded-xl border bg-background px-3">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-2 text-sm font-medium">
        <span>Choose areas</span>
        <span className="text-muted-foreground">{names.length} selected</span>
      </summary>
      <div className="grid max-h-52 gap-1 overflow-y-auto pb-2 sm:grid-cols-2">
        {options.map(({ id, name }) => {
          const checked = selected.includes(id);
          return <label key={id} className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-sm hover:bg-muted">
            <input type="checkbox" checked={checked} disabled={checked && selected.length === 1}
              onChange={event => onChange(event.target.checked ? [...selected, id] : selected.filter(area => area !== id))}/>
            {name}
          </label>;
        })}
      </div>
    </details>
    <p className="text-sm font-medium">{names.join(", ")}</p>
    <p className="text-xs text-muted-foreground">Select at least one area. Pickup distance and service approval still apply.</p>
  </fieldset>;
}
