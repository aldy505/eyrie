import type { UptimeBucket } from "@/lib/status-dashboard";
import {
  clamp,
  formatAvailability,
  formatBucketAge,
  formatDowntime,
  formatStatus,
} from "@/lib/status-dashboard";

type UptimeBarsProps = {
  buckets: UptimeBucket[];
  /** Outer wrapper (spacing, overflow behavior). */
  className?: string;
  /** Applied to every data bar; pair with a status class for coloring. */
  barClassName?: string;
  /** Applied to bars with no bucket data. */
  noDataBarClassName?: string;
};

export function UptimeBars({
  buckets,
  className,
  barClassName,
  noDataBarClassName,
}: UptimeBarsProps) {
  return (
    <div
      className={className}
      style={{
        display: "grid",
        gridAutoFlow: "column",
        gridAutoColumns: "minmax(0, 1fr)",
        alignItems: "end",
        height: 16,
        columnGap: "var(--uptime-bars-gap, 1px)",
      }}
    >
      {buckets.map((bucket) => {
        if (!bucket.hasData) {
          return (
            <div
              key={bucket.hoursAgo}
              className={noDataBarClassName}
              style={{ minHeight: 4 }}
              title={`No data • ${formatBucketAge(bucket.hoursAgo)}`}
            />
          );
        }

        const title = [
          formatStatus(bucket.status),
          formatBucketAge(bucket.hoursAgo),
          `Availability: ${formatAvailability(bucket.availabilityRatio)}`,
          `Downtime: ${formatDowntime(Math.round(bucket.downtimeMinutes))}`,
        ].join(" • ");

        return (
          <div
            key={bucket.hoursAgo}
            className={barClassName ? `${barClassName} ${bucket.status}` : bucket.status}
            style={{
              // A down bucket stays full height so a sustained outage reads as
              // one continuous red run instead of a row of short red slivers.
              height:
                bucket.status === "down"
                  ? "100%"
                  : `${Math.round(clamp(bucket.availabilityRatio, 0.25, 1) * 100)}%`,
              minHeight: 4,
            }}
            title={title}
          />
        );
      })}
    </div>
  );
}
