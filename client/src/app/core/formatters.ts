/** Brand shown for a row. The server resolves it (parser/brandResolver.js); the client never guesses. */
export function brandFor(row: { brandName?: string }): string {
  return row.brandName?.trim() || 'Unknown';
}

export function money(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined ? 'n/a' : `₹${value.toLocaleString('en-IN', { maximumFractionDigits: digits })}`;
}

export function number(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined || Number.isNaN(value)
    ? 'n/a'
    : value.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function compareValues<T extends object>(a: T, b: T, key: keyof T): number {
  const left = a[key];
  const right = b[key];
  if (left === right) return 0;
  if (left === null || left === undefined) return 1;
  if (right === null || right === undefined) return -1;
  return typeof left === 'string' && typeof right === 'string'
    ? left.localeCompare(right)
    : Number(left) - Number(right);
}

const SHORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1-31 Oct 2026", "28 Sep - 20 Oct 2026" or "28 Dec 2025 - 3 Jan 2026"; '' when a date is missing. */
export function periodText(from: string | null | undefined, to: string | null | undefined): string {
  if (!from || !to) return '';
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return '';
  if (fy === ty && fm === tm) return fd === td ? `${fd} ${SHORT_MONTH_NAMES[fm - 1]} ${fy}` : `${fd}-${td} ${SHORT_MONTH_NAMES[fm - 1]} ${fy}`;
  if (fy === ty) return `${fd} ${SHORT_MONTH_NAMES[fm - 1]} - ${td} ${SHORT_MONTH_NAMES[tm - 1]} ${fy}`;
  return `${fd} ${SHORT_MONTH_NAMES[fm - 1]} ${fy} - ${td} ${SHORT_MONTH_NAMES[tm - 1]} ${ty}`;
}

/** "1-31 Oct": the days without the year. */
export function dayRange(from: string | null | undefined, to: string | null | undefined): string {
  return periodText(from, to).replace(/ \d{4}$/, '');
}

/** A month in a list, with the days it covers: "October 2026 (1-31 Oct)". */
export function monthOption(month: { label: string; from?: string; to?: string }): string {
  const days = dayRange(month.from, month.to);
  return days ? `${month.label} (${days})` : month.label;
}

/** The days a month covers, said out loud when it is not finished: "1-31 Oct 2026" or "1-18 Nov 2026, uploaded so far". */
export function coveredDays(month: { from: string; to: string; partial: boolean }): string {
  return periodText(month.from, month.to) + (month.partial ? ', uploaded so far' : '');
}

/** "19 Nov"; with the year when asked: "19 Nov 2026". */
export function shortDate(date: string | null | undefined, year = false): string {
  const [y, m, d] = (date ?? '').split('-').map(Number);
  return y && m && d ? `${d} ${SHORT_MONTH_NAMES[m - 1]}${year ? ` ${y}` : ''}` : '';
}

/**
 * How much of its month an ads report covers: "Full month", "Report covers 20 of 31 days" or, when it runs from the
 * 1st to the last day but some days have no rows, "No data for 21 and 22 Sep".
 */
export function adsCoverage(from: string | undefined, to: string | undefined, missingDays: string[] = []): { days: string; full: boolean; note: string } {
  if (!from || !to) return { days: '', full: false, note: '' };
  const [year, month] = from.split('-').map(Number);
  const all = new Date(year, month, 0).getDate();
  const first = Number(from.slice(8, 10));
  const last = Number(to.slice(8, 10));
  const whole = first === 1 && last === all;
  if (whole && !missingDays.length) return { days: periodText(from, to), full: true, note: 'Full month' };
  if (whole && missingDays.length <= 3) {
    const names = missingDays.map((day) => String(Number(day.slice(8, 10))));
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return { days: periodText(from, to), full: false, note: `No data for ${list} ${SHORT_MONTH_NAMES[month - 1]}` };
  }
  return { days: periodText(from, to), full: false, note: `Report covers ${last - first + 1 - missingDays.length} of ${all} days` };
}
