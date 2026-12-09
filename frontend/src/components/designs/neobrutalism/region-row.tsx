import type { Metadata, RegionData } from "@/lib/status-dashboard";
import { getRegionStatus, getResponseTimeTone } from "@/lib/design-config";
import { formatDowntime, getWindowDowntimeMinutes } from "@/lib/status-dashboard";

type RegionRowProps = {
  region: RegionData["monitors"][number];
  metadata: Metadata;
  isLast: boolean;
};

export function RegionRow({ region, metadata, isLast }: RegionRowProps) {
  const status = getRegionStatus(region, metadata);
  const tone = getResponseTimeTone(region.response_time_ms);
  const downtime = getWindowDowntimeMinutes(region);

  return (
    <div className="neobrutalism-region-row">
      <span className="neobrutalism-region-tree" aria-hidden="true">
        {isLast ? "└─" : "├─"}
      </span>
      <span className="neobrutalism-region-name">{region.region}</span>
      {downtime > 0 && <span className="neobrutalism-downtime">↓ {formatDowntime(downtime)}</span>}
      <span className={`neobrutalism-region-time ${tone}`}>
        {Math.round(region.response_time_ms)}ms
      </span>
      <span className={`neobrutalism-status-square ${status}`} />
    </div>
  );
}
