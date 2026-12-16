import { db } from '../db/index.js'
import { bookings, meetings, rooms, users } from '../db/schema.js'
import { eq, and, or, sql } from 'drizzle-orm'
import { createHash, timingSafeEqual } from 'node:crypto'
import { countWords } from './words.js'

// Booking rules and helpers shared by the regular booking routes and the
// private-room routes.

/**
 * Error message when a description is shorter than the meeting's minimum word
 * count, or null when it's long enough (or the meeting sets no minimum).
 * @param {string | null | undefined} description
 * @param {number} minWords
 * @returns {string | null}
 */
export function descriptionTooShort(description, minWords) {
  if (!minWords || countWords(description) >= minWords) return null
  return `The description must be at least ${minWords} words long`
}

/**
 * Load everything the email templates need for a booking: the booking itself
 * plus its organizer, room and meeting. Returns null if the booking is gone.
 * @param {string} id
 * @returns {Promise<{booking: object, organizer: object, room: object, meeting: object}|null>}
 */
export async function loadBookingContext(id) {
  const [row] = await db
    .select({
      id: bookings.id,
      title: bookings.title,
      description: bookings.description,
      pendingDescription: bookings.pendingDescription,
      state: bookings.state,
      isIrtf: bookings.isIrtf,
      areas: bookings.areas,
      coOrganizers: bookings.coOrganizers,
      startsAt: bookings.startsAt,
      duration: bookings.duration,
      videoLinkUrl: bookings.videoLinkUrl,
      organizerName: users.name,
      organizerEmail: users.email,
      roomName: rooms.name,
      roomVideoLinkName: rooms.videoLinkName,
      roomVideoLinkUrl: rooms.videoLinkUrl,
      roomIsPrivate: rooms.isPrivate,
      roomSlug: rooms.slug,
      meetingNum: meetings.num,
      meetingCity: meetings.city,
      meetingCountry: meetings.country,
      meetingVenue: meetings.venue,
      meetingTimezone: meetings.timezone
    })
    .from(bookings)
    .innerJoin(users, eq(bookings.organizerId, users.id))
    .innerJoin(rooms, eq(bookings.roomId, rooms.id))
    .innerJoin(meetings, eq(bookings.meetingId, meetings.id))
    .where(eq(bookings.id, id))
    .limit(1)

  if (!row) return null

  return {
    booking: {
      id: row.id,
      title: row.title,
      description: row.description,
      pendingDescription: row.pendingDescription,
      state: row.state,
      isIrtf: row.isIrtf,
      areas: row.areas,
      coOrganizers: row.coOrganizers,
      startsAt: row.startsAt,
      duration: row.duration,
      videoLinkUrl: row.videoLinkUrl
    },
    organizer: { name: row.organizerName, email: row.organizerEmail },
    room: {
      name: row.roomName,
      videoLinkName: row.roomVideoLinkName,
      videoLinkUrl: row.roomVideoLinkUrl,
      isPrivate: row.roomIsPrivate,
      slug: row.roomSlug
    },
    meeting: {
      num: row.meetingNum,
      city: row.meetingCity,
      country: row.meetingCountry,
      venue: row.meetingVenue,
      timezone: row.meetingTimezone
    }
  }
}

/**
 * Check whether a proposed booking conflicts with existing bookings.
 * A conflict occurs when the proposed slot overlaps any existing (pending/confirmed) booking
 * in the same room, accounting for the meeting's buffer time.
 *
 * @param {string} roomId
 * @param {Date|string} startsAt
 * @param {number} duration  - minutes
 * @param {number} buffer    - minutes
 * @param {string|null} excludeBookingId - ignore this booking (for edits)
 * @returns {Promise<boolean>}
 */
export async function hasConflict(roomId, startsAt, duration, buffer, excludeBookingId = null) {
  const startTs = new Date(startsAt)
  const endTs = new Date(startTs.getTime() + duration * 60_000)
  const bufferMs = buffer * 60_000

  const bufferedStart = new Date(startTs.getTime() - bufferMs)
  const bufferedEnd = new Date(endTs.getTime() + bufferMs)

  // Find any booking in the same room whose interval overlaps our buffered window.
  const conditions = [
    eq(bookings.roomId, roomId),
    or(eq(bookings.state, 'pending'), eq(bookings.state, 'confirmed')),
    // existing booking starts before our buffered end AND ends after our buffered start
    sql`${bookings.startsAt} < ${bufferedEnd.toISOString()}`,
    sql`${bookings.endsAt} > ${bufferedStart.toISOString()}`
  ]

  if (excludeBookingId) {
    conditions.push(sql`${bookings.id} != ${excludeBookingId}`)
  }

  const conflicts = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(...conditions))
    .limit(1)

  return conflicts.length > 0
}

/**
 * Whether a meeting is currently accepting side-meeting requests: between its
 * submission open date and the end of the meeting (in the meeting's time zone).
 * @param {object} meeting
 * @returns {boolean}
 */
export function withinSubmissionWindow(meeting) {
  if (!meeting.allowRequestsFrom) return false
  try {
    const now = Temporal.Now.instant()
    const opensAtIso =
      meeting.allowRequestsFrom instanceof Date
        ? meeting.allowRequestsFrom.toISOString()
        : meeting.allowRequestsFrom
    if (Temporal.Instant.compare(now, Temporal.Instant.from(opensAtIso)) < 0) return false
    const endInstant = Temporal.PlainDate.from(meeting.endDate)
      .toZonedDateTime({
        timeZone: meeting.timezone || 'UTC',
        plainTime: Temporal.PlainTime.from('23:59:59')
      })
      .toInstant()
    return Temporal.Instant.compare(now, endInstant) <= 0
  } catch {
    return false
  }
}

/**
 * Whether a requested start time is at or after the meeting's minimum-notice
 * cutoff (now + meeting.minNotice). Rejects slots in the past or too soon.
 * @param {object} meeting
 * @param {string|Date} startsAt
 * @returns {boolean}
 */
export function meetsMinNotice(meeting, startsAt) {
  try {
    const cutoff = Temporal.Now.instant().add({ minutes: meeting.minNotice ?? 0 })
    const startInstant = Temporal.Instant.from(
      startsAt instanceof Date ? startsAt.toISOString() : startsAt
    )
    return Temporal.Instant.compare(startInstant, cutoff) >= 0
  } catch {
    return false
  }
}

/**
 * Whether a booking's start time has passed. Organizers may not cancel or amend
 * a side meeting once it is under way; admins still can.
 * @param {string|Date} startsAt
 * @returns {boolean}
 */
export function hasStarted(startsAt) {
  try {
    const startInstant = Temporal.Instant.from(
      startsAt instanceof Date ? startsAt.toISOString() : startsAt
    )
    return Temporal.Instant.compare(Temporal.Now.instant(), startInstant) >= 0
  } catch {
    // An unreadable timestamp shouldn't lock the organizer out.
    return false
  }
}

// ─── Private rooms ────────────────────────────────────────────────────────────

/**
 * The scheduling rules that apply to a room. Private rooms ignore the meeting's
 * inter-meeting buffer and minimum notice; regular rooms use the meeting as-is.
 * Returns a meeting-shaped object, so it can be passed anywhere a meeting is
 * expected (slot calculation, usage summaries).
 * @param {{ isPrivate?: boolean }} room
 * @param {object} meeting
 * @returns {object}
 */
export function meetingRulesForRoom(room, meeting) {
  if (!room?.isPrivate) return meeting
  return { ...meeting, buffer: 0, minNotice: 0 }
}

/**
 * Generate a URL-safe slug from a string.
 * @param {string} value
 * @returns {string}
 */
export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Whether a private room requires a passcode. */
export function roomHasPasscode(room) {
  return !!room?.passcode
}

/**
 * Constant-time check of a supplied passcode against the room's. Rooms without
 * a passcode always match.
 * @param {{ passcode?: string|null }} room
 * @param {unknown} supplied
 * @returns {boolean}
 */
export function passcodeMatches(room, supplied) {
  if (!roomHasPasscode(room)) return true
  if (typeof supplied !== 'string' || !supplied) return false
  // Hash both sides so the comparison is fixed-length (timingSafeEqual needs
  // equal-length buffers) and leaks nothing about the passcode's length.
  const a = createHash('sha256').update(room.passcode).digest()
  const b = createHash('sha256').update(supplied).digest()
  return timingSafeEqual(a, b)
}
