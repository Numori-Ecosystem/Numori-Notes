// Date, time, and timezone handling
//
// Results use one fixed format, "M/D/YYYY, h:mm:ss AM" (or "M/D/YYYY" or
// "h:mm AM"), whatever the device locale. useDisplayFormatter parses that
// format and applies the user's date/time preferences.
import { timezoneOffsets, cityTimezones, tzAbbrToIANA } from './constants'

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

/** Current time for a live clock line, in a zone if given, else the device's. */
export const formatLiveTime = (now, iana) =>
  iana ? formatWallDateTime(wallTimeIn(iana, now.getTime())) : formatDateTime(now)

// ---- Timezone handling ----

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const TZ_ABBR_ALT = Object.keys(timezoneOffsets).map(escapeRegExp).join('|')
const CITY_ALT = Object.keys(cityTimezones).map(escapeRegExp).join('|')
const TZ_TIME_RE = new RegExp(`^(${TZ_ABBR_ALT})\\s+time`, 'i')
const TIME_IN_CITY_RE = new RegExp(`^time\\s+in\\s+(${CITY_ALT})`, 'i')
const CITY_TIME_RE = new RegExp(`^(${CITY_ALT})\\s+time`, 'i')

const liveTimeIn = (iana, ctx) => {
  try {
    const instant = ctx.now.getTime()
    return {
      value: instant,
      display: formatWallDateTime(wallTimeIn(iana, instant)),
      liveTime: true,
      iana,
      isDateTime: true,
    }
  } catch (_e) {
    return null // unknown zone on this platform
  }
}

/**
 * Offset in hours for a conversion target: a zone abbreviation ("PST") uses its
 * fixed offset; a city uses its zone's real offset at that instant, so daylight
 * saving time is respected.
 */
const targetOffsetHours = (target, instant) => {
  const abbrOffset = timezoneOffsets[target.toUpperCase()]
  if (abbrOffset !== undefined) return abbrOffset
  const iana = cityTimezones[target] ?? tzAbbrToIANA[target.toUpperCase()]
  return iana ? offsetHoursAt(iana, instant) : null
}

export const handleTimezoneExpression = (input, ctx) => {
  // "PST time" or "EST time"
  const tzTimeMatch = input.match(TZ_TIME_RE)
  if (tzTimeMatch) {
    const iana = tzAbbrToIANA[tzTimeMatch[1].toUpperCase()]
    if (iana) {
      const result = liveTimeIn(iana, ctx)
      if (result) return result
    }
  }

  // "time in <City>" or "<City> time"
  const timeInCityMatch = input.match(TIME_IN_CITY_RE) || input.match(CITY_TIME_RE)
  if (timeInCityMatch) {
    const iana = cityTimezones[timeInCityMatch[1].toLowerCase()]
    if (iana) {
      const result = liveTimeIn(iana, ctx)
      if (result) return result
    }
  }

  // "H:MM am/pm TZ in <City/TZ>" e.g. "2:30 pm HKT in Berlin"
  const tzConvMatch = input.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?\s*([\w]+)\s+in\s+([\w\s]+)$/i)
  if (tzConvMatch) {
    let hours = parseInt(tzConvMatch[1])
    const minutes = parseInt(tzConvMatch[2])
    const ampm = (tzConvMatch[3] || '').toLowerCase()
    const sourceTz = tzConvMatch[4].toUpperCase()
    const target = tzConvMatch[5].trim().toLowerCase()

    if (ampm === 'pm' && hours !== 12) hours += 12
    if (ampm === 'am' && hours === 12) hours = 0

    const sourceIANA = tzAbbrToIANA[sourceTz]
    if (sourceIANA && hours < 24 && minutes < 60) {
      try {
        const now = ctx.now.getTime()
        const sourceOffset = timezoneOffsets[sourceTz] ?? offsetHoursAt(sourceIANA, now)
        // Today's date as seen in the source zone, at the given wall-clock time
        const today = new Date(now + sourceOffset * HOUR_MS)
        const instant =
          Date.UTC(
            today.getUTCFullYear(),
            today.getUTCMonth(),
            today.getUTCDate(),
            hours,
            minutes,
          ) -
          sourceOffset * HOUR_MS
        const targetOffset = targetOffsetHours(target, instant)
        if (targetOffset !== null) {
          const targetWall = new Date(instant + targetOffset * HOUR_MS)
          return {
            value: instant,
            display: formatClock(targetWall.getUTCHours(), targetWall.getUTCMinutes()),
          }
        }
      } catch (_e) {
        /* fall through */
      }
    }
  }

  return null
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
