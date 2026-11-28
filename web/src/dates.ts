import type { DatePrecision } from './api';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// Dates come from the server as "YYYY-MM-DD". We read the numbers directly
// instead of using new Date(), which can shift a day because of time zones.
function parts(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

export const yearOf = (iso: string | null) => (iso ? parts(iso).y : null);

// "1969-06-14" -> "June 14, 1969"  (or "June 1969", "1969", "the 1960s")
export function formatDate(iso: string | null, precision: DatePrecision = 'day'): string {
  if (!iso) return '';
  const { y, m, d } = parts(iso);
  switch (precision) {
    case 'decade': return `the ${Math.floor(y / 10) * 10}s`;
    case 'year': return String(y);
    case 'month': return `${MONTHS[m - 1]} ${y}`;
    default: return `${MONTHS[m - 1]} ${d}, ${y}`;
  }
}

// Short label for the timeline's left edge: "1969", or "1960s"
export function timelineMark(iso: string | null, precision: DatePrecision): string {
  if (!iso) return '';
  const { y } = parts(iso);
  return precision === 'decade' ? `${Math.floor(y / 10) * 10}s` : String(y);
}

// Full years between birth and death.
export function yearsLived(birth: string | null, death: string | null): number | null {
  if (!birth || !death) return null;
  const b = parts(birth);
  const e = parts(death);
  let age = e.y - b.y;
  if (e.m < b.m || (e.m === b.m && e.d < b.d)) age -= 1;
  return age >= 0 ? age : null;
}