import { describe, expect, it } from "vitest";
import {
  UPTIME_WINDOW_HOURS,
  buildUptimeBuckets,
  getWindowAvailability,
  getWindowDowntimeMinutes,
  getWindowObservedHours,
  type DowntimeBuckets,
  type DowntimeSource,
  type Metadata,
} from "@/lib/status-dashboard";

const metadata: Metadata = {
  title: "Test",
  show_last_updated: true,
  retention_days: 90,
  degraded_threshold_minutes: 10,
  failure_threshold_minutes: 15,
};

function sourceFor(downtimeForHour: (hoursAgo: number) => number | null): DowntimeSource {
  const buckets: DowntimeBuckets = {};
  for (let hoursAgo = 0; hoursAgo < UPTIME_WINDOW_HOURS; hoursAgo++) {
    const durationMinutes = downtimeForHour(hoursAgo);
    if (durationMinutes !== null) {
      buckets[String(hoursAgo)] = { duration_minutes: durationMinutes };
    }
  }
  return { hourly_downtimes: buckets };
}

describe("buildUptimeBuckets", () => {
  it("renders a fully down window as 24 red buckets, oldest to newest", () => {
    const source = sourceFor(() => 60);
    const buckets = buildUptimeBuckets([source], metadata);

    expect(buckets).toHaveLength(UPTIME_WINDOW_HOURS);
    expect(buckets[0].hoursAgo).toBe(UPTIME_WINDOW_HOURS - 1);
    expect(buckets.at(-1)?.hoursAgo).toBe(0);
    expect(buckets.map((bucket) => bucket.status)).toEqual(Array(UPTIME_WINDOW_HOURS).fill("down"));
    expect(buckets.every((bucket) => bucket.hasData)).toBe(true);
    expect(buckets.every((bucket) => bucket.availabilityRatio === 0)).toBe(true);

    const availability = getWindowAvailability([source]);
    expect(availability.availabilityRatio).toBe(0);
    expect(availability.downtimeMinutes).toBe(UPTIME_WINDOW_HOURS * 60);
    expect(availability.observedHours).toBe(UPTIME_WINDOW_HOURS);
  });

  it("renders a partially down window with a contiguous red run and green remainder", () => {
    const source = sourceFor((hoursAgo) => (hoursAgo < 12 ? 60 : 0));
    const buckets = buildUptimeBuckets([source], metadata);

    // Hours 0-11 are the 12 newest buckets, so they are the right half.
    expect(buckets.slice(0, 12).every((bucket) => bucket.status === "healthy")).toBe(true);
    expect(buckets.slice(12).every((bucket) => bucket.status === "down")).toBe(true);

    const availability = getWindowAvailability([source]);
    expect(availability.availabilityRatio).toBe(0.5);
    expect(availability.downtimeMinutes).toBe(12 * 60);
  });

  it("maps degraded and healthy buckets using the configured thresholds", () => {
    const buckets = buildUptimeBuckets(
      [
        sourceFor((hoursAgo) => {
          if (hoursAgo === 0) return 20;
          if (hoursAgo === 1) return 12;
          return 0;
        }),
      ],
      metadata,
    );

    expect(buckets.at(-1)?.status).toBe("down");
    expect(buckets.at(-2)?.status).toBe("degraded");
    expect(buckets.slice(0, -2).every((bucket) => bucket.status === "healthy")).toBe(true);
  });

  it("renders a fully up window as green buckets with 100% availability", () => {
    const source = sourceFor(() => 0);
    const buckets = buildUptimeBuckets([source], metadata);

    expect(buckets.map((bucket) => bucket.status)).toEqual(
      Array(UPTIME_WINDOW_HOURS).fill("healthy"),
    );
    expect(buckets.every((bucket) => bucket.availabilityRatio === 1)).toBe(true);

    const availability = getWindowAvailability([source]);
    expect(availability.availabilityRatio).toBe(1);
    expect(availability.downtimeMinutes).toBe(0);
  });

  it("marks hours without data as gray buckets instead of healthy or down", () => {
    const source = sourceFor(() => null);
    const buckets = buildUptimeBuckets([source], metadata);

    expect(buckets.every((bucket) => bucket.hasData === false)).toBe(true);
    expect(getWindowAvailability([source])).toEqual({
      downtimeMinutes: 0,
      observedHours: 0,
      availabilityRatio: 1,
    });
  });

  it("keeps gaps in the middle of the window gray", () => {
    const buckets = buildUptimeBuckets(
      [sourceFor((hoursAgo) => (hoursAgo === 10 ? null : 0))],
      metadata,
    );

    const missing = buckets.find((bucket) => bucket.hoursAgo === 10);
    expect(missing?.hasData).toBe(false);
    expect(
      buckets.filter((bucket) => bucket.hoursAgo !== 10).every((bucket) => bucket.hasData),
    ).toBe(true);
  });

  it("aggregates mixed child states with worst-child color and mean availability", () => {
    const downChild = sourceFor(() => 60);
    const healthyChild = sourceFor(() => 0);
    const buckets = buildUptimeBuckets([downChild, healthyChild], metadata);

    expect(buckets.map((bucket) => bucket.status)).toEqual(Array(UPTIME_WINDOW_HOURS).fill("down"));
    expect(buckets.every((bucket) => bucket.availabilityRatio === 0.5)).toBe(true);
    expect(buckets.every((bucket) => bucket.downtimeMinutes === 30)).toBe(true);

    const availability = getWindowAvailability([downChild, healthyChild]);
    expect(availability.availabilityRatio).toBe(0.5);
    expect(availability.downtimeMinutes).toBe(UPTIME_WINDOW_HOURS * 60);
    expect(availability.observedHours).toBe(UPTIME_WINDOW_HOURS * 2);
  });

  it("only marks parent buckets red where a child is actually down", () => {
    const intermittentlyDownChild = sourceFor((hoursAgo) =>
      hoursAgo >= UPTIME_WINDOW_HOURS - 6 ? 60 : 0,
    );
    const healthyChild = sourceFor(() => 0);
    const buckets = buildUptimeBuckets([intermittentlyDownChild, healthyChild], metadata);

    // The oldest six buckets (left) cover hours 23..18.
    expect(buckets.slice(0, 6).every((bucket) => bucket.status === "down")).toBe(true);
    expect(buckets.slice(6).every((bucket) => bucket.status === "healthy")).toBe(true);
    expect(buckets[0].availabilityRatio).toBe(0.5);
    expect(buckets[6].availabilityRatio).toBe(1);
  });

  it("counts only observed hours for window downtime and availability", () => {
    const partial = sourceFor((hoursAgo) => (hoursAgo < 6 ? 60 : hoursAgo < 12 ? 0 : null));

    expect(getWindowObservedHours(partial)).toBe(12);
    expect(getWindowDowntimeMinutes(partial)).toBe(6 * 60);
    expect(getWindowAvailability([partial])).toEqual({
      downtimeMinutes: 6 * 60,
      observedHours: 12,
      availabilityRatio: 0.5,
    });
  });
});
