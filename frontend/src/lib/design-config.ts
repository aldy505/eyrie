import type { Metadata, RegionData } from "@/lib/status-dashboard";
import {
  getAvailabilityStatus,
  getWindowDowntimeMinutes,
  type AvailabilityStatus,
} from "@/lib/status-dashboard";

export function getRegionStatus(
  region: RegionData["monitors"][number],
  metadata: Metadata,
): AvailabilityStatus {
  return getAvailabilityStatus(getWindowDowntimeMinutes(region), metadata);
}

export function getResponseTimeTone(ms: number): "fast" | "normal" | "slow" | "critical" {
  if (ms < 100) return "fast";
  if (ms < 500) return "normal";
  if (ms <= 2000) return "slow";
  return "critical";
}
