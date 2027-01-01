/** Adaptive date-stamp grouping for the session sidebar by modification time.
 *  Days with dense activity get their own day stamp; stretches of sparse days
 *  merge into shared stamps (like chat timestamp dividers, not rigid buckets). */

const DAY_MS = 86_400_000;

/** Minimum threads on one calendar day for that day to stand alone. */
export const DENSE_DAY_MIN_THREADS = 4;
/** Target maximum threads per merged sparse group. */
export const SPARSE_GROUP_TARGET_THREADS = 5;
/** Maximum calendar-day span a merged sparse group may cover. */
export const SPARSE_MAX_SPAN_DAYS = 7;

const startOfLocalDay = (time: number): number => {
  const date = new Date(time);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
};

const daySpan = (a: number, b: number): number =>
  Math.round(Math.abs(a - b) / DAY_MS);

export type TimestampItem = { index: number; time: number };
export type TimestampGroup = { labelTime: number; indices: number[] };

/** Groups newest-first `items` into standalone dense days and merged sparse
 *  stretches. `labelTime` is the newest modification time in each group. */
export const groupByTimestampStamps = (
  items: readonly TimestampItem[],
): TimestampGroup[] => {
  const sorted = [...items].sort(
    (a, b) => b.time - a.time || a.index - b.index,
  );
  const runs: { dayStart: number; items: TimestampItem[] }[] = [];
  for (const item of sorted) {
    const dayStart = startOfLocalDay(item.time);
    const last = runs[runs.length - 1];
    if (last && last.dayStart === dayStart) last.items.push(item);
    else runs.push({ dayStart, items: [item] });
  }

  const groups: TimestampGroup[] = [];
  let pending: TimestampItem[] = [];
  const flushPending = () => {
    if (pending.length === 0) return;
    groups.push({
      labelTime: pending[0]!.time,
      indices: pending.map((entry) => entry.index),
    });
    pending = [];
  };

  for (const run of runs) {
    if (run.items.length >= DENSE_DAY_MIN_THREADS) {
      flushPending();
      groups.push({
        labelTime: run.items[0]!.time,
        indices: run.items.map((entry) => entry.index),
      });
      continue;
    }
    const pendingSpan =
      pending.length > 0
        ? daySpan(startOfLocalDay(pending[0]!.time), run.dayStart)
        : 0;
    if (
      pending.length > 0 &&
      (pending.length + run.items.length > SPARSE_GROUP_TARGET_THREADS ||
        pendingSpan > SPARSE_MAX_SPAN_DAYS)
    ) {
      flushPending();
    }
    pending.push(...run.items);
  }
  flushPending();
  return groups;
};

export const ordinalDay = (day: number): string => {
  if (day % 100 >= 11 && day % 100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
};

type Translate = (key: string, options?: { count?: number }) => string;

/** Natural date-stamp label: `today`, `yesterday`, `3 days ago`, `last week`,
 *  `2 weeks ago`, `last month`, then `Nov 1st` (same year) or `Nov 1st, 2025`. */
export const formatSessionTimestamp = (
  time: number,
  now: number,
  t: Translate,
): string => {
  const date = new Date(time);
  const nowDate = new Date(now);
  const dayDiff = Math.round(
    (startOfLocalDay(now) - startOfLocalDay(time)) / DAY_MS,
  );

  if (dayDiff <= 0) return t("session.today");
  if (dayDiff === 1) return t("session.yesterday");
  if (dayDiff <= 6) return t("session.daysAgo", { count: dayDiff });
  if (dayDiff <= 13) return t("session.lastWeek");
  if (dayDiff <= 20) return t("session.weeksAgo", { count: 2 });
  if (dayDiff <= 27) return t("session.weeksAgo", { count: 3 });
  if (dayDiff <= 44) return t("session.lastMonth");

  const month = new Intl.DateTimeFormat("en-US", { month: "short" }).format(
    date,
  );
  const day = ordinalDay(date.getDate());
  return date.getFullYear() === nowDate.getFullYear()
    ? `${month} ${day}`
    : `${month} ${day}, ${date.getFullYear()}`;
};
