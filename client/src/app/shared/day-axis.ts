/** One date under a daily chart. `odd` and `rare` say on which smaller screens it is left out (see .sk-day-label in public/sleek.css). */
export interface DayLabel { x: number; text: string; odd: boolean; rare: boolean; }

/**
 * The dates under a daily chart that runs from `first` to `last` (days of one month): "1 Oct", "3 Oct" and so on, and
 * always the last day. x is a percentage of the chart's width. Smaller screens leave some out, never the first or the last.
 */
export function dayLabels(first: number, last: number, month: string): DayLabel[] {
  const count = last - first + 1;
  const shown = Array.from({ length: count }, (_, i) => i).filter((i) => i === count - 1 || (i % 2 === 0 && i < count - (count % 2 ? 0 : 2)));
  const end = shown.length - 1;
  return shown.map((day, i) => ({
    x: count > 1 ? (day / (count - 1)) * 100 : 50, text: `${first + day} ${month}`,
    odd: i !== end && (i % 2 === 1 || i === end - 1), rare: i !== end && (i % 4 !== 0 || end - i < 3),
  }));
}
