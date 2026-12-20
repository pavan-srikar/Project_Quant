import { describe, expect, it } from "vitest";
import {
  defaultDownloadRange,
  missingLocalMonths,
  monthsBetween,
  monthsFromDates,
} from "../lib/dataCoverage.ts";

describe("dataCoverage helpers", () => {
  it("enumerates inclusive month ranges across year boundaries", () => {
    expect(monthsBetween("2024-11", "2025-02")).toEqual([
      "2024-11",
      "2024-12",
      "2025-01",
      "2025-02",
    ]);
    expect(monthsBetween("2025-02", "2025-01")).toEqual([]);
    expect(monthsFromDates("2025-01-15", "2025-03-02")).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
    ]);
    expect(monthsFromDates("", "2025-03-02")).toEqual([]);
  });

  it("mirrors backend source selection (1m wins, else direct interval)", () => {
    const cov = [
      { interval: "1m", months: ["2025-01"] },
      { interval: "1h", months: ["2025-02", "2025-03"] },
    ];
    // Any 1m partition in the range wins, so 2025-02/03 are missing from 1m.
    expect(missingLocalMonths(cov, "1h", "2025-01-01", "2025-03-31")).toEqual([
      "2025-02",
      "2025-03",
    ]);
    // No 1m in range -> direct 1h partitions cover the window.
    expect(missingLocalMonths(cov, "1h", "2025-02-01", "2025-03-31")).toEqual([]);
    // Direct intervals missing months.
    expect(
      missingLocalMonths([{ interval: "4h", months: ["2025-01"] }], "4h", "2025-01-01", "2025-02-28"),
    ).toEqual(["2025-02"]);
    expect(missingLocalMonths([], "1m", "2025-01-01", "2025-01-31")).toEqual(["2025-01"]);
  });

  it("defaultDownloadRange returns the last three complete UTC months", () => {
    expect(defaultDownloadRange(new Date("2026-12-20T00:00:00Z"))).toEqual({
      start: "2026-09",
      end: "2026-11",
    });
    expect(defaultDownloadRange(new Date("2026-01-05T00:00:00Z"))).toEqual({
      start: "2025-10",
      end: "2025-12",
    });
  });
});
