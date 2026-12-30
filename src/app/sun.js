// Whether the sun is up, without asking for the location: at the main city of the computer's time zone.
import { PLACES } from './time-zones.js';

const { sin, cos, asin, atan2, PI } = Math;
const RAD = PI / 180;

/** [latitude, longitude] of a time zone. One that isn't a place, such as UTC: on the equator, where the clock's noon is noon. */
export function placeOf(zone, offset = new Date().getTimezoneOffset()) {
  const [region, ...city] = zone.split('/');
  const found = Object.hasOwn(PLACES, region) && PLACES[region].split(',').find((p) => p.startsWith(`${city.join('/')} `));
  return found ? found.split(' ').slice(1).map(Number) : [0, -offset / 4];
}
const here = () => placeOf(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); // each time: a laptop travels

/** Is the sun down? ms: as from Date.now(). The Astronomical Almanac's short formula, good to about a minute. */
export function isNight(ms, [lat, lon] = here()) {
  const days = (ms - Date.UTC(2000, 0, 1, 12)) / 864e5;
  const g = (357.529 + 0.98560028 * days) * RAD;
  const along = (280.459 + 0.98564736 * days + 1.915 * sin(g) + 0.02 * sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const up = asin(sin(tilt) * sin(along));
  const hour = (280.46062 + 360.98564737 * days + lon) * RAD - atan2(cos(tilt) * sin(along), cos(along));
  const height = asin(sin(lat * RAD) * sin(up) + cos(lat * RAD) * cos(up) * cos(hour));
  return height < -0.833 * RAD; // its upper edge, with the air bending the light
}

/** When the sun is up again, to a few minutes, or a day later where it stays down. */
export function sunriseAfter(ms, place = here()) {
  let at = ms;
  while (at < ms + 864e5 && isNight(at, place)) at += 5 * 60000;
  return at;
}
