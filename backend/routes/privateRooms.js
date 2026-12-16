import { db } from '../db/index.js'
import { meetings, rooms, bookings, users, activityLog } from '../db/schema.js'
import { eq, and, or, sql } from 'drizzle-orm'
import { calculateAvailableSlots } from '../lib/slots.js'
import { sendBookingApproved } from '../lib/email.js'
import {
  loadBookingContext,
  hasConflict,
  withinSubmissionWindow,
  meetsMinNotice,
  meetingRulesForRoom,
  roomHasPasscode,
  passcodeMatches
} from '../lib/bookingRules.js'

// ─── Private rooms ────────────────────────────────────────────────────────────
// Private rooms are isolated from the public schedule, calendar feed and public
// API. They are only reachable by meeting number + slug (the frontend serves
// them at /<num>/<slug>), and when the room has a passcode every request must
// carry it in the `x-room-passcode` header. These routes are deliberately not
// tagged 'Public', so they stay out of the OpenAPI docs.
//
// Booking differences vs regular rooms: bookings are confirmed immediately (no
// approvals, no approver emails), there's no meeting type / IETF area, and the
// meeting's inter-meeting buffer and minimum notice don't apply. The submission
// window still does.

const PASSCODE_HEADER = 'x-room-passcode'

// ── Passcode attempt throttling ─────────────────────────────────────────────
// A simple in-memory limit on wrong passcodes per client IP and room, so a
// passcode can't be brute-forced. Per-process, which is fine for a deterrent.
const MAX_FAILED_ATTEMPTS = 10
const FAILED_ATTEMPT_WINDOW_MS = 15 * 60_000
const failedAttempts = new Map()

function throttleKey(request, room) {
  return `${request.ip}:${room.id}`
}

function isThrottled(request, room) {
  const entry = failedAttempts.get(throttleKey(request, room))
  if (!entry) return false
  if (entry.resetAt <= Date.now()) {
    failedAttempts.delete(throttleKey(request, room))
    return false
  }
  return entry.count >= MAX_FAILED_ATTEMPTS
}

function recordFailedAttempt(request, room) {
  const key = throttleKey(request, room)
  const now = Date.now()
  const entry = failedAttempts.get(key)
  if (!entry || entry.resetAt <= now) {
    failedAttempts.set(key, { count: 1, resetAt: now + FAILED_ATTEMPT_WINDOW_MS })
  } else {
    entry.count++
  }
  // Keep the map from growing without bound.
  if (failedAttempts.size > 10_000) {
    for (const [k, v] of failedAttempts) if (v.resetAt <= now) failedAttempts.delete(k)
  }
}

/**
 * Look up a private room by meeting number + slug.
 * @returns {Promise<{ meeting: object, room: object } | null>}
 */
async function findPrivateRoom(num, slug) {
  const [row] = await db
    .select({ meeting: meetings, room: rooms })
    .from(rooms)
    .innerJoin(meetings, eq(rooms.meetingId, meetings.id))
    .where(
      and(
        eq(meetings.num, String(num)),
        eq(rooms.slug, String(slug).toLowerCase()),
        eq(rooms.isPrivate, true)
      )
    )
    .limit(1)
  return row ?? null
}

/**
 * Resolve the private room for a request and check its passcode. Sends the
 * error response itself and returns null when access is denied.
 *
 * @param {object} request
 * @param {object} reply
 * @param {{ allowLocked?: boolean }} [opts] - when true, a request with no
 *   passcode at all resolves to { locked: true } instead of a 401, so the page
 *   can show the passcode prompt.
 */
async function resolveAccess(request, reply, { allowLocked = false } = {}) {
  const { num, slug } = request.params
  const found = await findPrivateRoom(num, slug)
  if (!found) {
    reply.notFound('Room not found')
    return null
  }

  const { room } = found
  if (!roomHasPasscode(room)) return { ...found, locked: false }

  // The client URI-encodes the passcode: header values must be ASCII-safe.
  let supplied = request.headers[PASSCODE_HEADER]
  if (typeof supplied === 'string') {
    try {
      supplied = decodeURIComponent(supplied)
    } catch {
      // not encoded — use as-is
    }
  }
  if (!supplied) {
    if (allowLocked) return { ...found, locked: true }
    reply.unauthorized('A passcode is required for this room')
    return null
  }

  if (isThrottled(request, room)) {
    reply.tooManyRequests('Too many incorrect passcode attempts. Please try again later.')
    return null
  }
  if (!passcodeMatches(room, supplied)) {
    recordFailedAttempt(request, room)
    reply.forbidden('Incorrect passcode')
    return null
  }
  return { ...found, locked: false }
}

/** Meeting fields the private room page needs (mirrors the public schedule). */
function publicMeeting(meeting) {
  return {
    id: meeting.id,
    num: meeting.num,
    city: meeting.city,
    country: meeting.country,
    venue: meeting.venue,
    timezone: meeting.timezone,
    startDate: meeting.startDate,
    endDate: meeting.endDate,
    allowRequestsFrom: meeting.allowRequestsFrom,
    isActive: meeting.isActive,
    supportUntil: meeting.supportUntil
  }
}

function publicRoom(room) {
  return {
    id: room.id,
    name: room.name,
    slug: room.slug,
    description: room.description,
    capacity: room.capacity,
    color: room.color,
    availability: room.availability,
    videoLinkName: room.videoLinkName
  }
}

export default async function privateRoomsRoutes(fastify) {
  // ── GET /api/private/rooms/:num/:slug ─────────────────────────────────────
  // The private room, its meeting and its confirmed bookings. Without a
  // passcode (when one is set) only enough to render the passcode prompt is
  // returned: { locked: true, meeting: { num, city, country } }.
  fastify.get('/rooms/:num/:slug', async (request, reply) => {
    const access = await resolveAccess(request, reply, { allowLocked: true })
    if (!access) return reply

    const { meeting, room } = access
    if (access.locked) {
      return {
        locked: true,
        meeting: { num: meeting.num, city: meeting.city, country: meeting.country }
      }
    }

    const bookingRows = await db
      .select({
        id: bookings.id,
        roomId: bookings.roomId,
        roomName: rooms.name,
        title: bookings.title,
        description: bookings.description,
        organizerName: users.name,
        organizerEmail: users.email,
        coOrganizers: bookings.coOrganizers,
        startsAt: bookings.startsAt,
        duration: bookings.duration,
        endsAt: bookings.endsAt,
        // Fall back to the room's video link when the booking has none ("Default").
        videoLinkUrl: sql`COALESCE(${bookings.videoLinkUrl}, ${rooms.videoLinkUrl})`,
        videoLinkName: sql`COALESCE(${bookings.videoLinkName}, ${rooms.videoLinkName})`
      })
      .from(bookings)
      .innerJoin(rooms, eq(bookings.roomId, rooms.id))
      .innerJoin(users, eq(bookings.organizerId, users.id))
      .where(and(eq(bookings.roomId, room.id), eq(bookings.state, 'confirmed')))
      .orderBy(bookings.startsAt)

    return {
      locked: false,
      hasPasscode: roomHasPasscode(room),
      meeting: publicMeeting(meeting),
      room: publicRoom(room),
      bookings: bookingRows
    }
  })

  // ── GET /api/private/rooms/:num/:slug/slots ───────────────────────────────
  // Open start times for the given duration. No buffer or minimum notice.
  fastify.get(
    '/rooms/:num/:slug/slots',
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const durationMin = parseInt(request.query.duration, 10)
      if (isNaN(durationMin) || durationMin <= 0) {
        return reply.badRequest('duration must be a positive integer (minutes)')
      }

      const access = await resolveAccess(request, reply)
      if (!access) return reply
      const { meeting, room } = access

      const existingBookings = await db
        .select({
          id: bookings.id,
          startsAt: bookings.startsAt,
          duration: bookings.duration,
          state: bookings.state
        })
        .from(bookings)
        .where(
          and(
            eq(bookings.roomId, room.id),
            or(eq(bookings.state, 'pending'), eq(bookings.state, 'confirmed'))
          )
        )

      const slots = calculateAvailableSlots(
        room,
        meetingRulesForRoom(room, meeting),
        existingBookings,
        durationMin
      )
      return { slots }
    }
  )

  // ── POST /api/private/rooms/:num/:slug/bookings ───────────────────────────
  // Book the private room for the current user. Confirmed immediately.
  fastify.post(
    '/rooms/:num/:slug/bookings',
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const userId = request.session.userId
      const { startsAt, duration, title, description, coOrganizers, videoLinkUrl, videoLinkName } =
        request.body ?? {}

      const durationMin = Number(duration)
      if (!startsAt || !title?.trim() || !Number.isInteger(durationMin) || durationMin <= 0) {
        return reply.badRequest('Missing required fields: startsAt, duration, title')
      }

      const access = await resolveAccess(request, reply)
      if (!access) return reply
      const { meeting, room } = access
      const rules = meetingRulesForRoom(room, meeting)

      // The submission window still applies to private rooms. Admins may
      // submit outside it.
      if (!request.session.isAdmin && !withinSubmissionWindow(meeting)) {
        return reply.forbidden('Side meeting requests are not currently open for this meeting')
      }

      // No minimum notice for private rooms, but the slot can't be in the past.
      if (!request.session.isAdmin && !meetsMinNotice(rules, startsAt)) {
        return reply.badRequest('The requested time slot is in the past')
      }

      if (await hasConflict(room.id, startsAt, durationMin, rules.buffer)) {
        return reply.conflict('The requested time slot conflicts with an existing booking')
      }

      const [booking] = await db
        .insert(bookings)
        .values({
          meetingId: meeting.id,
          roomId: room.id,
          organizerId: userId,
          title: title.trim(),
          description: description ?? null,
          state: 'confirmed',
          isIrtf: false,
          areas: [],
          coOrganizers: Array.isArray(coOrganizers) ? coOrganizers : [],
          startsAt: new Date(startsAt),
          duration: durationMin,
          // Null = use the room's current link (see the regular booking route).
          videoLinkUrl: videoLinkUrl || null,
          videoLinkName: videoLinkName || null
        })
        .returning()

      await db.insert(activityLog).values([
        { userId, bookingId: booking.id, action: 'submitted', meta: { title: booking.title } },
        {
          userId,
          bookingId: booking.id,
          action: 'confirmed',
          meta: { previousState: 'pending', autoApproved: true, privateRoom: true }
        }
      ])

      // Organizer + co-organizers only; private rooms have no approvers.
      // Fire-and-forget: email problems must never fail the booking.
      loadBookingContext(booking.id)
        .then((ctx) => {
          if (ctx) sendBookingApproved(ctx, request.log)
        })
        .catch((err) => request.log.error({ err }, 'private booking notification failed'))

      return reply.code(201).send(booking)
    }
  )
}
