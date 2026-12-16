import { db } from '../db/index.js'
import { rooms, meetings, bookings } from '../db/schema.js'
import { eq, and, or, ne } from 'drizzle-orm'
import { calculateAvailableSlots, summarizeRoomUsage } from '../lib/slots.js'
import { meetingRulesForRoom, slugify } from '../lib/bookingRules.js'

/**
 * Normalise and validate the private-room fields of a create/update payload.
 * Private rooms need a slug (they're addressed by /<meeting num>/<slug>) that is
 * unique among the meeting's private rooms.
 *
 * @param {object} opts
 * @param {string} opts.meetingId
 * @param {boolean} opts.isPrivate
 * @param {string|undefined|null} opts.slug - requested slug (normalised here)
 * @param {string|undefined|null} opts.name - fallback source for the slug
 * @param {string|null} [opts.excludeRoomId] - the room being edited
 * @returns {Promise<{ error: string } | { slug: string }>}
 */
async function resolvePrivateSlug({ meetingId, isPrivate, slug, name, excludeRoomId = null }) {
  const normalized = slugify(slug || name || '')
  if (!isPrivate) return { slug: normalized }
  if (!normalized) {
    return { error: 'A URL slug is required for private rooms' }
  }
  const clashes = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(
      and(
        eq(rooms.meetingId, meetingId),
        eq(rooms.slug, normalized),
        eq(rooms.isPrivate, true),
        excludeRoomId ? ne(rooms.id, excludeRoomId) : undefined
      )
    )
    .limit(1)
  if (clashes.length) {
    return {
      error: `Another private room in this meeting already uses the URL slug "${normalized}"`
    }
  }
  return { slug: normalized }
}

/** Trimmed passcode, or null when blank. */
function normalizePasscode(passcode) {
  const value = typeof passcode === 'string' ? passcode.trim() : ''
  return value || null
}

export default async function roomsRoutes(fastify) {
  // ── GET /api/meetings/:meetingId/rooms ────────────────────────────────────
  // Rooms for a meeting with booking counts. Admin only.
  fastify.get(
    '/meetings/:meetingId/rooms',
    {
      preHandler: fastify.authenticateAdmin
    },
    async (request, reply) => {
      const { meetingId } = request.params

      const [meeting] = await db.select().from(meetings).where(eq(meetings.id, meetingId)).limit(1)

      if (!meeting) {
        return reply.notFound('Meeting not found')
      }

      const rows = await db
        .select({
          id: rooms.id,
          meetingId: rooms.meetingId,
          name: rooms.name,
          slug: rooms.slug,
          description: rooms.description,
          capacity: rooms.capacity,
          color: rooms.color,
          availability: rooms.availability,
          videoLinkUrl: rooms.videoLinkUrl,
          videoLinkName: rooms.videoLinkName,
          isPrivate: rooms.isPrivate,
          passcode: rooms.passcode,
          createdAt: rooms.createdAt,
          updatedAt: rooms.updatedAt
        })
        .from(rooms)
        .where(eq(rooms.meetingId, meetingId))
        .orderBy(rooms.name)

      // Active bookings for this meeting, grouped by room, to compute usage that
      // accounts for the inter-meeting buffer and minimum bookable length.
      const activeBookings = await db
        .select({
          roomId: bookings.roomId,
          startsAt: bookings.startsAt,
          duration: bookings.duration,
          state: bookings.state
        })
        .from(bookings)
        .where(
          and(
            eq(bookings.meetingId, meetingId),
            or(eq(bookings.state, 'pending'), eq(bookings.state, 'confirmed'))
          )
        )

      const byRoom = new Map()
      for (const b of activeBookings) {
        if (!byRoom.has(b.roomId)) byRoom.set(b.roomId, [])
        byRoom.get(b.roomId).push(b)
      }

      return rows.map((room) => {
        const roomBookings = byRoom.get(room.id) || []
        const rules = meetingRulesForRoom(room, meeting)
        const usage = summarizeRoomUsage(room, rules, roomBookings, rules.buffer)
        return {
          ...room,
          bookingCount: roomBookings.length,
          windowMinutes: usage.windowMinutes,
          bookedMinutes: usage.bookedMinutes,
          bookableFreeMinutes: usage.bookableFreeMinutes
        }
      })
    }
  )

  // ── POST /api/meetings/:meetingId/rooms ───────────────────────────────────
  // Create a room for a meeting. Admin only.
  fastify.post(
    '/meetings/:meetingId/rooms',
    {
      preHandler: fastify.authenticateAdmin
    },
    async (request, reply) => {
      const { meetingId } = request.params

      const meeting = await db
        .select({ id: meetings.id })
        .from(meetings)
        .where(eq(meetings.id, meetingId))
        .limit(1)

      if (!meeting.length) {
        return reply.notFound('Meeting not found')
      }

      const {
        name,
        slug,
        description,
        capacity,
        color,
        availability,
        videoLinkUrl,
        videoLinkName,
        isPrivate,
        passcode
      } = request.body

      if (!name) {
        return reply.badRequest('name is required')
      }

      const resolved = await resolvePrivateSlug({ meetingId, isPrivate: !!isPrivate, slug, name })
      if (resolved.error) {
        return reply.badRequest(resolved.error)
      }

      const [room] = await db
        .insert(rooms)
        .values({
          meetingId,
          name,
          slug: resolved.slug,
          description: description ?? null,
          capacity: capacity ?? 0,
          color: color ?? 'sky',
          availability: availability ?? [[], [], [], [], []],
          videoLinkUrl: videoLinkUrl ?? null,
          videoLinkName: videoLinkName ?? 'Webex',
          isPrivate: !!isPrivate,
          passcode: isPrivate ? normalizePasscode(passcode) : null
        })
        .returning()

      return reply.code(201).send(room)
    }
  )

  // ── GET /api/rooms/:id ────────────────────────────────────────────────────
  // Single room. Admin only.
  fastify.get(
    '/rooms/:id',
    {
      preHandler: fastify.authenticateAdmin
    },
    async (request, reply) => {
      const { id } = request.params

      const [room] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)

      if (!room) {
        return reply.notFound('Room not found')
      }

      return room
    }
  )

  // ── PUT /api/rooms/:id ────────────────────────────────────────────────────
  // Update a room. Admin only.
  fastify.put(
    '/rooms/:id',
    {
      preHandler: fastify.authenticateAdmin
    },
    async (request, reply) => {
      const { id } = request.params

      const [existing] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)

      if (!existing) {
        return reply.notFound('Room not found')
      }

      const {
        name,
        slug,
        description,
        capacity,
        color,
        availability,
        videoLinkUrl,
        videoLinkName,
        isPrivate,
        passcode
      } = request.body

      const updateData = { updatedAt: new Date() }

      if (name !== undefined) {
        updateData.name = name
      }

      // A private room's slug is its address, so it only changes when set
      // explicitly; a regular room's slug follows its name as before.
      const nextIsPrivate = isPrivate !== undefined ? !!isPrivate : existing.isPrivate
      if (isPrivate !== undefined) {
        updateData.isPrivate = nextIsPrivate
      }
      if (
        slug !== undefined ||
        (nextIsPrivate && !existing.isPrivate) ||
        (name !== undefined && !nextIsPrivate)
      ) {
        const resolved = await resolvePrivateSlug({
          meetingId: existing.meetingId,
          isPrivate: nextIsPrivate,
          slug: slug !== undefined ? slug : nextIsPrivate ? existing.slug : undefined,
          name: name ?? existing.name,
          excludeRoomId: id
        })
        if (resolved.error) {
          return reply.badRequest(resolved.error)
        }
        updateData.slug = resolved.slug
      }
      if (!nextIsPrivate) {
        updateData.passcode = null
      } else if (passcode !== undefined) {
        updateData.passcode = normalizePasscode(passcode)
      }
      if (description !== undefined) {
        updateData.description = description
      }
      if (capacity !== undefined) {
        updateData.capacity = capacity
      }
      if (color !== undefined) {
        updateData.color = color
      }
      if (availability !== undefined) {
        updateData.availability = availability
      }
      if (videoLinkUrl !== undefined) {
        updateData.videoLinkUrl = videoLinkUrl
      }
      if (videoLinkName !== undefined) {
        updateData.videoLinkName = videoLinkName
      }

      const [updated] = await db.update(rooms).set(updateData).where(eq(rooms.id, id)).returning()

      return updated
    }
  )

  // ── DELETE /api/rooms/:id ─────────────────────────────────────────────────
  // Delete a room (bookings cascade). Admin only.
  fastify.delete(
    '/rooms/:id',
    {
      preHandler: fastify.authenticateAdmin
    },
    async (request, reply) => {
      const { id } = request.params

      const existing = await db
        .select({ id: rooms.id })
        .from(rooms)
        .where(eq(rooms.id, id))
        .limit(1)

      if (!existing.length) {
        return reply.notFound('Room not found')
      }

      await db.delete(rooms).where(eq(rooms.id, id))

      return { success: true }
    }
  )

  // ── GET /api/rooms/:id/slots ──────────────────────────────────────────────
  // Available slots for a room. Requires authentication (not admin-only).
  fastify.get(
    '/rooms/:id/slots',
    {
      preHandler: fastify.authenticate
    },
    async (request, reply) => {
      const { id } = request.params
      const { duration, meetingId } = request.query

      if (!duration) {
        return reply.badRequest('duration query param is required')
      }

      const durationMin = parseInt(duration, 10)
      if (isNaN(durationMin) || durationMin <= 0) {
        return reply.badRequest('duration must be a positive integer (minutes)')
      }

      const [room] = await db.select().from(rooms).where(eq(rooms.id, id)).limit(1)

      // Private rooms are only exposed through their own (passcode-checked)
      // routes; admins can still query them here.
      if (!room || (room.isPrivate && !request.session.isAdmin)) {
        return reply.notFound('Room not found')
      }

      // Resolve the meeting: use meetingId param, or fall back to the room's own meeting.
      const targetMeetingId = meetingId || room.meetingId

      const [meeting] = await db
        .select()
        .from(meetings)
        .where(eq(meetings.id, targetMeetingId))
        .limit(1)

      if (!meeting) {
        return reply.notFound('Meeting not found')
      }

      // Fetch existing bookings for this room.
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
            eq(bookings.roomId, id),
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
}
