// Date, time, and timezone handling
//
// Results use one fixed format, "M/D/YYYY, h:mm:ss AM" (or "M/D/YYYY" or
// "h:mm AM"), whatever the device locale. useDisplayFormatter parses that
// format and applies the user's date/time preferences.
import { timezoneOffsets, cityTimezones } from './constants'

const HOUR_MS = 3_600_000

// ---- Formatting ----

const pad2 = (n) => String(n).padStart(2, '0')

const formatClock = (hours, minutes, seconds) => {
  const ampm = hours >= 12 ? 'PM' : 'AM'
  const h12 = hours % 12 || 12
  const secs = seconds === undefined ? '' : `:${pad2(seconds)}`
  return `${h12}:${pad2(minutes)}${secs} ${ampm}`
}

const formatWallDate = (t) => `${t.month}/${t.day}/${t.year}`
const formatWallDateTime = (t) => `${formatWallDate(t)}, ${formatClock(t.hour, t.minute, t.second)}`

const localWallTime = (d) => ({
  year: d.getFullYear(),
  month: d.getMonth() + 1,
  day: d.getDate(),
  hour: d.getHours(),
  minute: d.getMinutes(),
  second: d.getSeconds(),
})

/** Format a Date in the device's time zone. */
export const formatDateTime = (d) => formatWallDateTime(localWallTime(d))
export const formatDate = (d) => formatWallDate(localWallTime(d))

// Wall-clock time of an instant in an IANA zone
const wallTimeIn = (iana, instant) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: iana,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant))
  const get = (type) => Number(parts.find((p) => p.type === type)?.value)
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  }
}

/** UTC offset in hours of an IANA zone at an instant (accounts for DST). */
export const offsetHoursAt = (iana, instant) => {
  const t = wallTimeIn(iana, instant)
  const asUTC = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second)
  return (asUTC - Math.floor(instant / 1000) * 1000) / HOUR_MS
}

// ---- Time zones ----
//
// A zone is either a city, which follows its real time zone including
// daylight saving ("Berlin", "new york"), or an abbreviation, which is a fixed
// UTC offset by definition ("PST" is always UTC−8, "PDT" UTC−7).

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ZONE_ALT = [...Object.keys(timezoneOffsets), ...Object.keys(cityTimezones)]
  .sort((a, b) => b.length - a.length)
  .map((name) => escapeRegExp(name).replace(/ /g, '\\s+'))
  .join('|')
const ZONE_TIME_RE = new RegExp(`^(${ZONE_ALT})\\s+time$`, 'i')
const TIME_IN_ZONE_RE = new RegExp(`^time\\s+in\\s+(${ZONE_ALT})$`, 'i')
// "2:30 pm HKT in Berlin", "9 am London in Tokyo", "14:00 new york in UTC"
const CONVERSION_RE = new RegExp(
  `^(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\s+(${ZONE_ALT})\\s+(?:in|to)\\s+(${ZONE_ALT})$`,
  'i',
)

/** { iana } for a city, { offset } (hours) for an abbreviation, or null. */
export const resolveZone = (text) => {
  const name = text.trim().replace(/\s+/g, ' ')
  const offset = timezoneOffsets[name.toUpperCase()]
  if (offset !== undefined) return { offset }
  const iana = cityTimezones[name.toLowerCase()]
  return iana ? { iana } : null
}

const zoneOffsetAt = (zone, instant) => zone.offset ?? offsetHoursAt(zone.iana, instant)

const wallTimeInZone = (zone, instant) => {
  if (zone.iana) return wallTimeIn(zone.iana, instant)
  const d = new Date(instant + zone.offset * HOUR_MS)
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  }
}

// "+05:30" for a fixed offset; IANA names as they are
const zoneId = (zone) => {
  if (zone.iana) return zone.iana
  const minutes = Math.round(Math.abs(zone.offset) * 60)
  const sign = zone.offset < 0 ? '-' : '+'
  return `${sign}${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`
}

const zoneFromId = (id) => {
  const fixed = /^([+-])(\d{2}):(\d{2})$/.exec(id)
  if (!fixed) return { iana: id }
  const hours = Number(fixed[2]) + Number(fixed[3]) / 60
  return { offset: fixed[1] === '-' ? -hours : hours }
}

/**
 * Current time for a live clock line, in the line's time zone (an IANA name
 * or a fixed offset such as "-08:00"), or the device's.
 */
export const formatLiveTime = (now, timeZone) =>
  timeZone
    ? formatWallDateTime(wallTimeInZone(zoneFromId(timeZone), now.getTime()))
    : formatDateTime(now)

// The instant when the clock in a zone shows the given wall time. Two passes
// settle the offset when it changes near that time (daylight saving).
const instantAt = (zone, y, month, day, hour, minute) => {
  const asUTC = Date.UTC(y, month - 1, day, hour, minute)
  const guess = asUTC - zoneOffsetAt(zone, asUTC) * HOUR_MS
  return asUTC - zoneOffsetAt(zone, guess) * HOUR_MS
}

const liveTimeIn = (zone, ctx) => {
  try {
    const instant = ctx.now.getTime()
    return {
      value: instant,
      display: formatWallDateTime(wallTimeInZone(zone, instant)),
      liveTime: true,
      timeZone: zoneId(zone),
    }
  } catch (_e) {
    return null // unknown zone on this platform
  }
}

/**
 * Clock lines and time zone conversions:
 *   "PST time", "Tokyo time", "time in Madrid"  → a live clock
 *   "2:30 pm HKT in Berlin"                     → that moment on Berlin's clock
 * The conversion uses today's date in the source zone. If the target clock is
 * on another day, the result shows the date too.
 */
export const handleTimezoneExpression = (input, ctx) => {
  const clock = input.match(ZONE_TIME_RE) ?? input.match(TIME_IN_ZONE_RE)
  if (clock) {
    const zone = resolveZone(clock[1])
    return zone ? liveTimeIn(zone, ctx) : null
  }

  const conversion = input.match(CONVERSION_RE)
  if (!conversion) return null
  const [, h, m, ampm, sourceName, targetName] = conversion
  // A bare hour needs am/pm: "9 am London in Tokyo", not "9 London in Tokyo"
  if (m === undefined && !ampm) return null
  let hours = parseInt(h)
  const minutes = m === undefined ? 0 : parseInt(m)
  const meridiem = (ampm ?? '').toLowerCase()
  if (meridiem && (hours < 1 || hours > 12)) return null
  if (meridiem === 'pm' && hours !== 12) hours += 12
  if (meridiem === 'am' && hours === 12) hours = 0
  if (hours > 23 || minutes > 59) return null

  const source = resolveZone(sourceName)
  const target = resolveZone(targetName)
  if (!source || !target) return null
  try {
    const today = wallTimeInZone(source, ctx.now.getTime())
    const instant = instantAt(source, today.year, today.month, today.day, hours, minutes)
    const there = wallTimeInZone(target, instant)
    const sameDay =
      there.year === today.year && there.month === today.month && there.day === today.day
    const display = sameDay
      ? formatClock(there.hour, there.minute)
      : formatWallDateTime({ ...there, second: 0 })
    return { value: instant, display }
  } catch (_e) {
    return null // unknown zone on this platform
  }
}

// ---- Date keywords and calendar arithmetic ----

/** Timestamp for "now", "today", "next week", … relative to `now`, or null. */
export const getDateFromKeyword = (keyword, now) => {
  const kw = keyword.toLowerCase().trim()
  const date = new Date(now.getTime())
  if (kw === 'now' || kw === 'time') return date.getTime()
  date.setHours(0, 0, 0, 0)
  if (kw === 'today') return date.getTime()
  if (kw === 'yesterday') date.setDate(date.getDate() - 1)
  else if (kw === 'tomorrow') date.setDate(date.getDate() + 1)
  else if (kw === 'next week') date.setDate(date.getDate() + 7)
  else if (kw === 'last week') date.setDate(date.getDate() - 7)
  else if (kw === 'next month') return addCalendarMonths(date.getTime(), 1)
  else if (kw === 'last month') return addCalendarMonths(date.getTime(), -1)
  else if (kw === 'next year') return addCalendarMonths(date.getTime(), 12)
  else if (kw === 'last year') return addCalendarMonths(date.getTime(), -12)
  else return null
  return date.getTime()
}

/**
 * Add whole calendar months to a timestamp ("today + 2 months" is the same
 * day two months later). The day is clamped to the end of a shorter month:
 * Jan 31 + 1 month is Feb 28, not Mar 3. Null if months isn't whole.
 */
export const addCalendarMonths = (ms, months) => {
  if (!Number.isInteger(months)) return null
  const date = new Date(ms)
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + months)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  date.setDate(Math.min(day, lastDay))
  return date.getTime()
}

const DAY_MS = 86_400_000

/**
 * Add calendar days in local time: "today + 1 day" is tomorrow at the same
 * clock time, even across a daylight saving change (when that day has 23 or
 * 25 hours). A fractional part is added as elapsed time.
 */
export const addCalendarDays = (ms, days) => {
  const whole = Math.trunc(days)
  const date = new Date(ms)
  date.setDate(date.getDate() + whole)
  return date.getTime() + (days - whole) * DAY_MS
}

// Local wall-clock reading of an instant, as if it were UTC. Subtracting two
// of these ignores daylight saving changes between them.
const wallClockMs = (ms) => {
  const d = new Date(ms)
  return Date.UTC(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds(),
  )
}

/**
 * Time from `b` to `a` in seconds. Whole calendar days are counted as days
 * ("next week - today" is 7 days even if a daylight saving change makes it
 * 167 hours); anything else is elapsed time ("now - (now - 2 hours)").
 */
export const secondsBetween = (a, b) => {
  const wall = wallClockMs(a) - wallClockMs(b)
  return wall % DAY_MS === 0 ? wall / 1000 : (a - b) / 1000
}
