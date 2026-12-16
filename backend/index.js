import 'dotenv/config'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import fastifySession from '@fastify/session'
import fastifyCors from '@fastify/cors'
import fastifySensible from '@fastify/sensible'
import fastifyStatic from '@fastify/static'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'

import { db, runMigrations } from './db/index.js'
import { users } from './db/schema.js'
import { PostgresSessionStore } from './lib/sessionStore.js'

import authRoutes from './routes/auth.js'
import dashboardRoutes from './routes/dashboard.js'
import meetingsRoutes from './routes/meetings.js'
import roomsRoutes from './routes/rooms.js'
import bookingsRoutes from './routes/bookings.js'
import usersRoutes from './routes/users.js'
import settingsRoutes from './routes/settings.js'
import publicRoutes from './routes/public.js'
import calendarRoutes from './routes/calendar.js'
import privateRoomsRoutes from './routes/privateRooms.js'
import { invalidatePublicCache } from './lib/cache.js'

const isProd = process.env.NODE_ENV === 'production'

const fastify = Fastify({
  // Behind a TLS-terminating proxy/ingress in staging & production, so trust
  // X-Forwarded-* headers. Without this, request.protocol stays 'http' and
  // @fastify/session refuses to set the secure session cookie (breaks OAuth).
  trustProxy: isProd,
  logger: isProd
    ? true
    : {
        transport: {
          target: 'pino-pretty',
          options: {
            ignore: 'pid,hostname'
          }
        }
      }
})

// ─── Plugins ──────────────────────────────────────────────────────────────────

await fastify.register(fastifyCors, {
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']
})

await fastify.register(fastifyCookie)

await fastify.register(fastifySession, {
  secret: process.env.SESSION_SECRET,
  // Persist sessions in Postgres so logins survive backend restarts/redeploys.
  store: new PostgresSessionStore(),
  cookie: {
    secure: isProd,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days in ms
  },
  saveUninitialized: false
})

await fastify.register(fastifySensible)

// ─── API documentation (OpenAPI / Swagger) ─────────────────────────────────────
// Public, self-serve documentation for the unauthenticated read endpoints so
// third-party apps, AI agents, etc. can consume the side-meetings data. Only
// routes explicitly tagged 'Public' are exposed here — everything else (session
// authed admin/user routes) is hidden via the transform below, so this never
// leaks the internal API surface. UI is served at /api/docs, raw spec at
// /api/docs/json.
const publicApiUrl = process.env.PUBLIC_API_URL || process.env.FRONTEND_URL || ''

await fastify.register(fastifySwagger, {
  openapi: {
    openapi: '3.1.0',
    info: {
      title: 'IETF Side Meetings — Public API',
      description:
        'Read-only, unauthenticated access to IETF side-meetings data: meetings, ' +
        'rooms and confirmed bookings. Intended for third-party apps and integrations.',
      version: '1.0.0'
    },
    servers: publicApiUrl ? [{ url: publicApiUrl }] : [],
    tags: [{ name: 'Public', description: 'Unauthenticated public data' }]
  },
  // Only surface routes explicitly opted in with the 'Public' tag; hide the rest.
  transform: ({ schema, url }) => {
    if (!schema?.tags?.includes('Public')) {
      return { schema: { ...schema, hide: true }, url }
    }
    return { schema, url }
  }
})

// Top-bar logo for the docs: the inverted (dark-background) IETF mark, vendored
// in backend/assets/ so it ships with the backend in the container image. The
// swagger-ui plugin embeds the image bytes as a data URI, so we read the file
// once at startup rather than referencing a URL.
const logoSvg = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'assets/ietf-inverted.svg')
)

await fastify.register(fastifySwaggerUi, {
  routePrefix: '/api/docs',
  uiConfig: {
    docExpansion: 'list',
    deepLinking: true
  },
  // Replace the default Fastify logo in the top bar with the IETF mark.
  logo: {
    type: 'image/svg+xml',
    content: logoSvg,
    href: '/',
    target: '_self'
  }
})

// ─── Auth decorators ──────────────────────────────────────────────────────────

fastify.decorate('authenticate', async function authenticate(request, reply) {
  if (!request.session.userId) {
    return reply.unauthorized('Authentication required')
  }
})

fastify.decorate('authenticateAdmin', async function authenticateAdmin(request, reply) {
  if (!request.session.userId) {
    return reply.unauthorized('Authentication required')
  }
  if (!request.session.isAdmin) {
    return reply.forbidden('Admin access required')
  }
})

// ─── Public cache invalidation ──────────────────────────────────────────────
// Any successful mutating request (admin create/update/delete, booking actions,
// etc.) drops the public read cache so the schedule/calendar reflect changes
// immediately. Read-only GET/HEAD requests leave the cache intact.
fastify.addHook('onResponse', async (request, reply) => {
  const method = request.method
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && reply.statusCode < 400) {
    invalidatePublicCache()
  }
})

// ─── Routes ───────────────────────────────────────────────────────────────────

await fastify.register(authRoutes, { prefix: '/api/auth' })

await fastify.register(dashboardRoutes, {
  prefix: '/api/dashboard'
})

await fastify.register(meetingsRoutes, { prefix: '/api/meetings' })

await fastify.register(roomsRoutes, { prefix: '/api' })

await fastify.register(bookingsRoutes, { prefix: '/api' })

await fastify.register(usersRoutes, { prefix: '/api/users' })

await fastify.register(settingsRoutes, { prefix: '/api/settings' })

await fastify.register(publicRoutes, { prefix: '/api/public' })

await fastify.register(privateRoomsRoutes, { prefix: '/api/private' })

await fastify.register(calendarRoutes, { prefix: '/calendar' })

// ─── Static client (SPA) ──────────────────────────────────────────────────────
// Serve the precompiled Nuxt SPA from the same origin as the API. Registered
// after the API/calendar routes so those always win. `nuxt generate` emits the
// client into ../.output/public, including a 200.html SPA fallback. Requests for
// real assets are served directly; any other unmatched GET falls back to the SPA
// entrypoint so client-side routing (e.g. /admin/rooms) resolves on the browser.
const clientDir = join(dirname(fileURLToPath(import.meta.url)), '../.output/public')

if (existsSync(clientDir)) {
  await fastify.register(fastifyStatic, {
    root: clientDir,
    wildcard: false
  })

  fastify.setNotFoundHandler((request, reply) => {
    if (
      request.method !== 'GET' ||
      request.url.startsWith('/api') ||
      request.url.startsWith('/calendar')
    ) {
      return reply.notFound()
    }
    return reply.sendFile('200.html')
  })

  fastify.log.warn(`Serving static client from ${clientDir}`)
} else {
  fastify.log.warn(`No client build at ${clientDir} — running API only (run "npm run build")`)
}

// ─── Database migrations ──────────────────────────────────────────────────────
// Optionally apply pending Drizzle migrations on boot. Enabled with
// AUTO_MIGRATE=true so single-container deployments stay schema-current without a
// separate migration job; leave it unset when migrations run as a dedicated step.
// Runs before admin seeding, which depends on the tables existing.
if (process.env.AUTO_MIGRATE === 'true') {
  fastify.log.warn('AUTO_MIGRATE enabled — applying pending migrations…')
  await runMigrations()
  fastify.log.warn('Database migrations up to date')
}

// ─── Initial admin seeding ──────────────────────────────────────────────────
// On a fresh deployment the database has no users, so nobody can log in and
// promote others to admin. If SETUP_ADMIN_EMAIL is set and the users table is
// empty, seed a single admin with that email. On their first OAuth login the
// auth callback upserts by email and links the account, preserving admin rights.
async function seedInitialAdmin() {
  const email = process.env.SETUP_ADMIN_EMAIL?.trim().toLowerCase()
  if (!email) return

  const existing = await db.select({ id: users.id }).from(users).limit(1)
  if (existing.length > 0) return

  await db.insert(users).values({
    email,
    name: 'Administrator',
    isAdmin: true,
    isActive: true
  })

  fastify.log.warn(`Seeded initial admin account: ${email}`)
}

await seedInitialAdmin()

// ─── Start ────────────────────────────────────────────────────────────────────

const port = Number(process.env.BACKEND_PORT) || 4000

try {
  await fastify.listen({ port, host: '0.0.0.0' })
  fastify.log.warn(`Server listening on port ${port}`)
} catch (err) {
  fastify.log.error(err)
  process.exit(1)
}
