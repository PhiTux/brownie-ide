import { getLocale } from '../paraglide/runtime';

const relative = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });

/** "heute", "vor 3 Tagen", and the date if it is longer ago. */
export function dayOf(time: number): string {
	const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
	const days = Math.round((midnight(time) - midnight(Date.now())) / 86_400_000);
	return days > -7 ? relative.format(days, 'day') : new Date(time).toLocaleDateString(getLocale());
}

export const dateOf = (time: number) => new Date(time).toLocaleDateString(getLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });

const clock = new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
const dayWithYear = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

export const timeOf = (time: number) => clock.format(time);

/** "Freitag, 15. Januar, 12:00" */
export function momentOf(time: number): string {
	const sameYear = new Date(time).getFullYear() === new Date().getFullYear();
	return `${(sameYear ? day : dayWithYear).format(time)}, ${clock.format(time)}`;
}

const short = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'numeric' });

/** "Fr., 15.1.", for a day that is near. */
export const shortDayOf = (time: number) => short.format(time);

/** "Fr., 15.1., 12:00", where there is little space. */
export const shortMomentOf = (time: number) => (new Date(time).getFullYear() === new Date().getFullYear() ? `${short.format(time)}, ${clock.format(time)}` : `${dateOf(time)}, ${clock.format(time)}`);
