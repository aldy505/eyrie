import type { DowntimeSource, Metadata, RegionData, UptimeData } from "@/lib/status-dashboard";
import { formatAvailability, getWindowAvailability } from "@/lib/status-dashboard";
import { NodeAccordion } from "./node-accordion";

type ServiceCardProps = {
  service: UptimeData["monitors"][number];
  regionMap: Record<string, RegionData["monitors"]>;
  metadata: Metadata;
  openIds: ReadonlySet<string>;
  onToggleNode: (monitorId: string) => void;
};

export function ServiceCard({
  service,
  regionMap,
  metadata,
  openIds,
  onToggleNode,
}: ServiceCardProps) {
  const sources = service.monitors.flatMap((monitor): DowntimeSource[] => {
    const regions = regionMap[monitor.id] ?? [];
    return regions.length > 0 ? regions : [monitor];
  });
  const availability = formatAvailability(getWindowAvailability(sources).availabilityRatio);

  return (
    <section className="neobrutalism-service-card">
      <header className="neobrutalism-service-header">
        <h2 className="neobrutalism-service-name">{service.name}</h2>
        <span className="neobrutalism-service-uptime">{availability}</span>
      </header>

      {service.monitors.length === 0 ? (
        <p className="neobrutalism-empty">No monitors configured</p>
      ) : (
        service.monitors.map((monitor) => (
          <NodeAccordion
            key={monitor.id}
            monitor={monitor}
            regions={regionMap[monitor.id] ?? []}
            metadata={metadata}
            isOpen={openIds.has(monitor.id)}
            onToggle={() => onToggleNode(monitor.id)}
          />
        ))
      )}
    </section>
  );
}
