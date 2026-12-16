// Single-event .ics download for a booking shown on a schedule ("Add to
// calendar"). Shared by the public schedule and private room pages.

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function icsStamp(instantStr: string) {
  const z = Temporal.Instant.from(instantStr).toZonedDateTimeISO('UTC')
  return `${z.year}${pad(z.month)}${pad(z.day)}T${pad(z.hour)}${pad(z.minute)}${pad(z.second)}Z`
}

function escapeIcs(s: string) {
  return (s || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

export function downloadBookingIcs(booking: any) {
  if (!booking) return
  const start = icsStamp(booking.startsAt)
  const endInstant = Temporal.Instant.from(booking.startsAt)
    .add({ minutes: booking.duration })
    .toString()
  const end = icsStamp(endInstant)
  const url = booking.videoLinkUrl || ''
  const desc = (booking.description || '') + (url ? `\n\nJoin: ${url}` : '')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IETF Side Meetings//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${booking.id}@sidemeetings.ietf.org`,
    `DTSTAMP:${start}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeIcs(booking.title)}`,
    `LOCATION:${escapeIcs(booking.roomName)}`,
    `DESCRIPTION:${escapeIcs(desc)}`,
    url ? `URL:${escapeIcs(url)}` : '',
    'END:VEVENT',
    'END:VCALENDAR'
  ].filter(Boolean)
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = `${(booking.title || 'side-meeting').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(href)
}
