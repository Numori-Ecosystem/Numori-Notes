// Date, time, and timezone handling
//
// Results use one fixed format, "M/D/YYYY, h:mm:ss AM" (or "M/D/YYYY" or
// "h:mm AM"), whatever the device locale. useDisplayFormatter parses that
// format and applies the user's date/time preferences.
import { timezoneOffsets, cityTimezones, tzAbbrToIANA } from './constants'
import { evaluateMath, formatResult } from './math'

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

// ---- Date/Time handling ----

const DATE_KEYWORDS = [
  'now',
  'time',
  'today',
  'yesterday',
  'tomorrow',
  'next week',
  'last week',
  'next month',
  'last month',
  'next year',
  'last year',
]
// Longest first so "next week" is replaced before "week"-like fragments
const SORTED_KEYWORDS = [...DATE_KEYWORDS].sort((a, b) => b.length - a.length)

const DURATION_RE =
  /(\d+(?:\.\d+)?)\s*(second|seconds|sec|minute|minutes|min(?!us)|hour|hours|day|days|week|weeks|month|months|year|years)\b/gi

const getDateFromKeyword = (keyword, now) => {
  const kw = keyword.toLowerCase().trim()
  const date = new Date(now.getTime())
  if (kw === 'now' || kw === 'time') return date.getTime()
  date.setHours(0, 0, 0, 0)
  if (kw === 'today') return date.getTime()
  if (kw === 'yesterday') date.setDate(date.getDate() - 1)
  else if (kw === 'tomorrow') date.setDate(date.getDate() + 1)
  else if (kw === 'next week') date.setDate(date.getDate() + 7)
  else if (kw === 'last week') date.setDate(date.getDate() - 7)
  else if (kw === 'next month') date.setMonth(date.getMonth() + 1)
  else if (kw === 'last month') date.setMonth(date.getMonth() - 1)
  else if (kw === 'next year') date.setFullYear(date.getFullYear() + 1)
  else if (kw === 'last year') date.setFullYear(date.getFullYear() - 1)
  else return null
  return date.getTime()
}

const durationMs = (amount, unit) => {
  const u = unit.toLowerCase()
  if (u === 'second' || u === 'seconds' || u === 'sec') return amount * 1000
  if (u.startsWith('min')) return amount * 60_000
  if (u === 'hour' || u === 'hours') return amount * HOUR_MS
  if (u === 'day' || u === 'days') return amount * 86_400_000
  if (u === 'week' || u === 'weeks') return amount * 604_800_000
  if (u === 'month' || u === 'months') return amount * 2_592_000_000
  return amount * 31_536_000_000 // year(s)
}

// Largest whole unit that expresses a duration exactly, e.g. "2 weeks"
const formatDuration = (ms) => {
  const seconds = ms / 1000
  const days = seconds / 86400
  const candidates = [
    [days / 365, 'year'],
    [days / 30, 'month'],
    [days / 7, 'week'],
    [days, 'day'],
    [seconds / 3600, 'hour'],
    [seconds / 60, 'minute'],
    [seconds, 'second'],
  ]
  for (const [amount, unit] of candidates) {
    if (amount >= 1 && Number.isInteger(amount))
      return `${amount} ${unit}${amount === 1 ? '' : 's'}`
  }
  return `${formatResult(days)} days`
}

export const handleDateExpression = (input, ctx) => {
  const hasDateKeyword = DATE_KEYWORDS.some((kw) => new RegExp(`\\b${kw}\\b`, 'i').test(input))
  const hasTimePeriod = new RegExp(DURATION_RE.source, 'i').test(input)
  if (!hasDateKeyword && !hasTimePeriod) return null

  let expression = input
  for (const keyword of SORTED_KEYWORDS) {
    const regex = new RegExp(`\\b${keyword}\\b`, 'gi')
    if (regex.test(expression)) {
      const timestamp = getDateFromKeyword(keyword, ctx.now)
      if (timestamp !== null) expression = expression.replace(regex, `(${timestamp})`)
    }
  }

  expression = expression.replace(
    DURATION_RE,
    (_, amount, unit) => `(${durationMs(parseFloat(amount), unit)})`,
  )

  try {
    const result = evaluateMath(expression, ctx)
    if (!hasDateKeyword) return { value: result, display: formatDuration(result) }
    const isLive = /^\s*(now|time)\s*$/i.test(input)
    return {
      value: result,
      display: formatDateTime(new Date(result)),
      isDateTime: true,
      ...(isLive && { liveTime: true }),
    }
  } catch (_e) {
    const inputLower = input.toLowerCase().trim()
    const timestamp = getDateFromKeyword(inputLower, ctx.now)
    if (timestamp !== null) {
      const date = new Date(timestamp)
      const isLive = inputLower === 'now' || inputLower === 'time'
      return {
        value: timestamp,
        display: isLive ? formatDateTime(date) : formatDate(date),
        isDateTime: true,
        ...(isLive && { liveTime: true }),
      }
    }
  }
  return null
}
