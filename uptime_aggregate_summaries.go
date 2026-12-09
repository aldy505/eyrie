package main

import (
	"math"
	"slices"
	"strings"
	"time"
)

const uptimeDataCacheTTL = 15 * time.Minute

func utcDayStart(value time.Time) time.Time {
	value = value.UTC()
	return time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, time.UTC)
}

func daysAgo(now time.Time, date time.Time) int {
	return int(utcDayStart(now).Sub(utcDayStart(date)) / (24 * time.Hour))
}

// uptimeWindowBounds returns the UTC hour buckets covered by the uptime
// history window: the current (possibly partial) hour plus the previous
// uptimeHistoryWindowHours-1 hours.
func uptimeWindowBounds(now time.Time) (time.Time, time.Time) {
	currentHour := now.UTC().Truncate(time.Hour)
	start := currentHour.Add(-(uptimeHistoryWindowHours - 1) * time.Hour)
	return start, start.Add(uptimeHistoryWindowHours * time.Hour)
}

func hourlyDowntimeMinutes(successRate int) int {
	rate := min(max(successRate, 0), 100)
	return int(math.Round(float64(100-rate) * 60 / 100))
}

func bucketHoursAgo(now time.Time, bucketStart time.Time) (int, bool) {
	hoursAgo := int(now.UTC().Truncate(time.Hour).Sub(bucketStart.UTC().Truncate(time.Hour)) / time.Hour)
	if hoursAgo < 0 || hoursAgo >= uptimeHistoryWindowHours {
		return 0, false
	}
	return hoursAgo, true
}

func summarizeHourlyMonitorAggregates(rows []MonitorHistoricalHourlyAggregate, now time.Time) DowntimeBuckets {
	buckets := make(DowntimeBuckets, len(rows))
	for _, row := range rows {
		hoursAgo, ok := bucketHoursAgo(now, row.BucketStart)
		if !ok {
			continue
		}
		buckets[hoursAgo] = DowntimeBucket{DurationMinutes: hourlyDowntimeMinutes(row.SuccessRate)}
	}
	return buckets
}

func summarizeHourlyRegionAggregates(rows []MonitorHistoricalRegionHourlyAggregate, now time.Time) map[string]DowntimeBuckets {
	bucketsByRegion := make(map[string]DowntimeBuckets)
	for _, row := range rows {
		hoursAgo, ok := bucketHoursAgo(now, row.BucketStart)
		if !ok {
			continue
		}
		buckets, exists := bucketsByRegion[row.Region]
		if !exists {
			buckets = make(DowntimeBuckets)
			bucketsByRegion[row.Region] = buckets
		}
		buckets[hoursAgo] = DowntimeBucket{DurationMinutes: hourlyDowntimeMinutes(row.SuccessRate)}
	}
	return bucketsByRegion
}

// summarizeHourlyDowntimesFromRaw is the raw-data fallback used when hourly
// aggregates are unavailable. Each failed probe is treated as one minute of
// downtime, matching the legacy daily fallback, capped at the hour length.
func summarizeHourlyDowntimesFromRaw(rows []MonitorHistorical, isSuccessful func(statusCode int, explicitSuccess bool) bool, now time.Time) DowntimeBuckets {
	failuresByHour := make(map[time.Time]int)
	for _, row := range rows {
		if isSuccessful(row.StatusCode, row.Success) {
			continue
		}
		failuresByHour[row.CreatedAt.UTC().Truncate(time.Hour)]++
	}

	buckets := make(DowntimeBuckets, len(failuresByHour))
	for bucketStart, failures := range failuresByHour {
		hoursAgo, ok := bucketHoursAgo(now, bucketStart)
		if !ok {
			continue
		}
		buckets[hoursAgo] = DowntimeBucket{DurationMinutes: min(failures, 60)}
	}
	return buckets
}

func summarizeUptimeHistoricalAggregates(rows []MonitorHistoricalDailyAggregate) UptimeDataHistorical {
	summary := UptimeDataHistorical{
		DailyDowntimes:  DowntimeBuckets{},
		HourlyDowntimes: DowntimeBuckets{},
	}

	var totalLatency int64
	now := time.Now().UTC()
	for _, row := range rows {
		summary.MonitorAge++
		totalLatency += int64(row.AvgLatencyMs)
		summary.DailyDowntimes[daysAgo(now, row.Date)] = DowntimeBucket{
			DurationMinutes: (100 - row.SuccessRate) * 1440 / 100,
		}
	}

	if summary.MonitorAge > 0 {
		summary.LatencyMs = totalLatency / int64(summary.MonitorAge)
	}

	return summary
}

func summarizeRegionHistoricalAggregates(rows []MonitorHistoricalRegionDailyAggregate) []UptimeDataByRegionMonitor {
	monitorsByRegion := make(map[string]*UptimeDataByRegionMonitor)
	now := time.Now().UTC()

	for _, row := range rows {
		monitor, ok := monitorsByRegion[row.Region]
		if !ok {
			monitor = &UptimeDataByRegionMonitor{
				Region:          row.Region,
				Downtimes:       DowntimeBuckets{},
				HourlyDowntimes: DowntimeBuckets{},
			}
			monitorsByRegion[row.Region] = monitor
		}

		monitor.Age++
		monitor.ResponseTimeMs += int64(row.AvgLatencyMs)
		monitor.Downtimes[daysAgo(now, row.Date)] = DowntimeBucket{
			DurationMinutes: (100 - row.SuccessRate) * 1440 / 100,
		}
	}

	monitors := make([]UptimeDataByRegionMonitor, 0, len(monitorsByRegion))
	for _, monitor := range monitorsByRegion {
		if monitor.Age > 0 {
			monitor.ResponseTimeMs /= int64(monitor.Age)
		}
		monitors = append(monitors, *monitor)
	}

	slices.SortStableFunc(monitors, func(a, b UptimeDataByRegionMonitor) int {
		return strings.Compare(a.Region, b.Region)
	})

	return monitors
}

type successPredicate func(statusCode int, explicitSuccess bool) bool

func (p successPredicate) IsSuccessfulStatus(statusCode int, explicitSuccess bool) bool {
	return p(statusCode, explicitSuccess)
}

func resolveSuccessPredicate(successSource []any) func(int, bool) bool {
	if len(successSource) == 0 || successSource[0] == nil {
		return func(_ int, explicitSuccess bool) bool { return explicitSuccess }
	}

	switch value := successSource[0].(type) {
	case Monitor:
		return value.IsSuccessfulStatus
	case *Monitor:
		if value == nil {
			return func(_ int, explicitSuccess bool) bool { return explicitSuccess }
		}
		return value.IsSuccessfulStatus
	case successPredicate:
		return value
	case func(int, bool) bool:
		return value
	default:
		return func(_ int, explicitSuccess bool) bool { return explicitSuccess }
	}
}

func summarizeUptimeRegionHistoricalRows(regionData map[string][]MonitorHistorical, successSource ...any) []UptimeDataByRegionMonitor {
	monitors := make([]UptimeDataByRegionMonitor, 0, len(regionData))
	now := time.Now().UTC()
	isSuccessful := resolveSuccessPredicate(successSource)

	for region, historicals := range regionData {
		dailyBucket := make(map[time.Time][]MonitorHistorical)
		for _, mh := range historicals {
			year, month, day := mh.CreatedAt.Date()
			bucketDate := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
			dailyBucket[bucketDate] = append(dailyBucket[bucketDate], mh)
		}

		regionMonitor := UptimeDataByRegionMonitor{
			Region:          region,
			Downtimes:       DowntimeBuckets{},
			HourlyDowntimes: DowntimeBuckets{},
		}
		failuresByHour := make(map[time.Time]int)

		for date, dayHistoricals := range dailyBucket {
			var totalLatency int64
			var totalChecks int64
			var downtimeMinutes int

			for _, mh := range dayHistoricals {
				totalLatency += int64(mh.LatencyMs)
				totalChecks++
				if !isSuccessful(mh.StatusCode, mh.Success) {
					downtimeMinutes += 1
					failuresByHour[mh.CreatedAt.UTC().Truncate(time.Hour)]++
				}
			}

			if totalChecks == 0 {
				continue
			}

			regionMonitor.ResponseTimeMs += totalLatency / totalChecks
			regionMonitor.Downtimes[daysAgo(now, date)] = DowntimeBucket{
				DurationMinutes: downtimeMinutes,
			}
			regionMonitor.Age++
		}

		if regionMonitor.Age > 0 {
			regionMonitor.ResponseTimeMs /= int64(regionMonitor.Age)
		}

		for bucketStart, failures := range failuresByHour {
			hoursAgo, ok := bucketHoursAgo(now, bucketStart)
			if !ok {
				continue
			}
			regionMonitor.HourlyDowntimes[hoursAgo] = DowntimeBucket{DurationMinutes: min(failures, 60)}
		}

		monitors = append(monitors, regionMonitor)
	}

	slices.SortStableFunc(monitors, func(a, b UptimeDataByRegionMonitor) int {
		return strings.Compare(a.Region, b.Region)
	})

	return monitors
}
