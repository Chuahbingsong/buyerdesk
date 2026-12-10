// All display times are Malaysia time regardless of the device's timezone.
export const TIME_ZONE = 'Asia/Kuala_Lumpur'

const localeFor = (lang) => (lang?.startsWith('zh') ? 'zh-CN' : 'en-MY')

const dayKeyFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** YYYY-MM-DD of the instant in Kuala Lumpur. */
export function klDayKey(value) {
  return dayKeyFmt.format(new Date(value))
}

function dayDiff(value, now = new Date()) {
  // Day keys are plain dates, so parsing them as UTC gives whole-day differences.
  const a = Date.parse(klDayKey(value))
  const b = Date.parse(klDayKey(now))
  return Math.round((b - a) / 86_400_000)
}

export function formatClock(value, lang) {
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value))
}

/** Short time for the conversation list: 14:05 / Yesterday / Mon / 03/12/26. */
export function formatListTime(value, t, lang) {
  if (!value) return ''
  const diff = dayDiff(value)
  if (diff <= 0) return formatClock(value, lang)
  if (diff === 1) return t('time.yesterday')
  if (diff < 7) {
    return new Intl.DateTimeFormat(localeFor(lang), { timeZone: TIME_ZONE, weekday: 'short' }).format(new Date(value))
  }
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  }).format(new Date(value))
}

/** e.g. 03/12/2026, 14:05 (Malaysia time). */
export function formatDateTime(value, lang) {
  if (!value) return ''
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value))
}

/** Label for the date separator between chat bubbles. */
export function formatDateSeparator(value, t, lang) {
  const diff = dayDiff(value)
  if (diff <= 0) return t('time.today')
  if (diff === 1) return t('time.yesterday')
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: TIME_ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value))
}
