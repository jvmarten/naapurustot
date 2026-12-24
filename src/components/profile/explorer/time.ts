/** Helsinki wall-clock time for the sun and route tabs (the visitor's own zone may differ). */
export const TZ = 'Europe/Helsinki';

// Built once: the sun tab asks for a hundred instants at a time, on every frame of a scrub.
const WALL = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Minutes past local midnight in Helsinki → the instant, on the day of `day` (a Helsinki date). */
export function helsinkiInstant(day: Date, minutes: number): Date {
  const y = day.getUTCFullYear(), mo = day.getUTCMonth(), d = day.getUTCDate();
  const guess = Date.UTC(y, mo, d, 0, Math.floor(minutes));
  // The zone's offset at that moment (EET +2 / EEST +3), read back from Intl.
  const parts = WALL.formatToParts(new Date(guess));
  const g = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  const shown = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'));
  return new Date(guess - (shown - guess) + (minutes % 1) * 60000);
}

/** An instant → Helsinki wall-clock time as `YYYY-MM-DDTHH:mm`, a datetime-local input's value. */
export function toHelsinkiWall(d: Date): string {
  const parts = WALL.formatToParts(d);
  const g = (k: string) => parts.find((p) => p.type === k)!.value;
  return `${g('year')}-${g('month')}-${g('day')}T${String(Number(g('hour')) % 24).padStart(2, '0')}:${g('minute')}`;
}
/** The reverse: `YYYY-MM-DDTHH:mm` read as Helsinki time → the instant. */
export function fromHelsinkiWall(s: string): Date {
  return helsinkiInstant(new Date(`${s.slice(0, 10)}T00:00:00Z`), Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)));
}

export /** Today's date in Helsinki as a UTC-midnight Date (only its Y-M-D is used). */
function helsinkiToday(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  return new Date(`${s}T00:00:00Z`);
}
export const nowMinutes = () => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':');
  return (Number(p[0]) % 24) * 60 + Number(p[1]);
};

