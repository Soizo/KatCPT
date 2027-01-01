import { describe, expect, it } from "vitest";
import { activeDialIndex } from "./thread-time-dial";
import {
  formatSessionTimestamp,
  groupByTimestampStamps,
  ordinalDay,
} from "./session-groups";

const now = new Date(2026, 10, 20, 12, 0, 0).getTime(); // Nov 20, 2026 noon
const dayAt = (daysAgo: number, hour = 10) => {
  const d = new Date(2026, 10, 20, hour, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
};

const translate = (key: string, opts?: Record<string, unknown>) =>
  opts?.count !== undefined ? `${opts.count}:${key}` : key;

describe("groupByTimestampStamps", () => {
  it("merges sparse days into one shared date stamp", () => {
    // One thread on each of the last 3 days: one group, newest time as stamp.
    const groups = groupByTimestampStamps([
      { index: 0, time: dayAt(1, 9) },
      { index: 1, time: dayAt(2, 15) },
      { index: 2, time: dayAt(3, 11) },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.labelTime).toBe(dayAt(1, 9));
    expect(groups[0]?.indices).toEqual([0, 1, 2]);
  });

  it("keeps busy days standalone while merging surrounding sparse days", () => {
    const entries = [
      { index: 0, time: dayAt(0, 18) },
      // Dense yesterday: 5 threads -> own group
      ...Array.from({ length: 5 }, (_, i) => ({
        index: 1 + i,
        time: dayAt(1, 16 - i),
      })),
      // Sparse 2 days ago and 3 days ago -> merged together
      { index: 6, time: dayAt(2, 10) },
      { index: 7, time: dayAt(3, 10) },
    ];
    const groups = groupByTimestampStamps(entries);
    expect(groups).toHaveLength(3);
    expect(groups[0]).toEqual({
      labelTime: dayAt(0, 18),
      indices: [0],
    });
    expect(groups[1]).toEqual({
      labelTime: dayAt(1, 16),
      indices: [1, 2, 3, 4, 5],
    });
    expect(groups[2]).toEqual({
      labelTime: dayAt(2, 10),
      indices: [6, 7],
    });
  });
});

describe("formatSessionTimestamp and ordinalDay", () => {
  it("formats natural relative labels and month ordinals", () => {
    expect(formatSessionTimestamp(dayAt(0), now, translate)).toBe(
      "session.today",
    );
    expect(formatSessionTimestamp(dayAt(1), now, translate)).toBe(
      "session.yesterday",
    );
    expect(formatSessionTimestamp(dayAt(3), now, translate)).toBe(
      "3:session.daysAgo",
    );
    expect(formatSessionTimestamp(dayAt(10), now, translate)).toBe(
      "session.lastWeek",
    );
    expect(formatSessionTimestamp(dayAt(30), now, translate)).toBe(
      "session.lastMonth",
    );
    // 60 days before Nov 20, 2026 = Sep 21, 2026 (same year -> no year suffix)
    expect(formatSessionTimestamp(dayAt(60), now, translate)).toBe("Sep 21st");
    // Last year -> includes year
    const past = new Date(2025, 10, 1, 9, 0, 0).getTime();
    expect(formatSessionTimestamp(past, now, translate)).toBe("Nov 1st, 2025");
    expect(
      formatSessionTimestamp(new Date(2026, 0, 2, 9).getTime(), now, translate),
    ).toBe("Jan 2nd");
  });

  it("snaps dial scroll offsets to clamped detent indices", () => {
    expect(activeDialIndex(0, 28, 5)).toBe(0);
    expect(activeDialIndex(13, 28, 5)).toBe(0);
    expect(activeDialIndex(15, 28, 5)).toBe(1);
    expect(activeDialIndex(28 * 3 + 2, 28, 5)).toBe(3);
    expect(activeDialIndex(-20, 28, 5)).toBe(0);
    expect(activeDialIndex(999, 28, 5)).toBe(4);
  });

  it("handles English ordinal exceptions", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinalDay)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "31st",
    ]);
  });
});
