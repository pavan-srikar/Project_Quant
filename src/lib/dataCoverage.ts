/** Month helpers for local downloaded crypto data coverage checks. */

export interface CoverageIntervalLike {
  interval: string;
  months: string[];
}

export function monthsBetween(startMonth: string, endMonth: string): string[] {
  const [sy, sm] = startMonth.split("-").map(Number);
  const [ey, em] = endMonth.split("-").map(Number);
  if (!sy || !sm || !ey || !em) return [];
  if (sy * 12 + sm > ey * 12 + em) return [];
  const months: string[] = [];
  let year = sy;
  let month = sm;
  while (year * 12 + month <= ey * 12 + em) {
    months.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export function monthsFromDates(startDate: string, endDate: string): string[] {
  const start = startDate.slice(0, 7);
  const end = endDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(start) || !/^\d{4}-\d{2}$/.test(end)) return [];
  return monthsBetween(start, end);
}

/**
 * Mirrors the backend's local source selection: any 1m partitions in the range
 * win (resampled on read), otherwise direct-interval partitions are used.
 */
export function missingLocalMonths(
  coverage: CoverageIntervalLike[],
  interval: string,
  startDate: string,
  endDate: string,
): string[] {
  const wanted = monthsFromDates(startDate, endDate);
  if (wanted.length === 0) return [];
  const byInterval = new Map(coverage.map((d) => [d.interval, new Set(d.months)]));
  const oneMin = byInterval.get("1m");
  const usesOneMin = wanted.some((m) => oneMin?.has(m));
  const source = usesOneMin ? oneMin : byInterval.get(interval);
  return wanted.filter((m) => !source?.has(m));
}

function isoMonth(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Default download window: the last three complete UTC months. */
export function defaultDownloadRange(now: Date = new Date()): { start: string; end: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1));
  return { start: isoMonth(start), end: isoMonth(end) };
}
