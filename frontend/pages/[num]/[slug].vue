<template>
  <!-- Top bar -->
  <header class="w-full max-w-[1100px] flex items-center justify-between gap-3 gap-y-3 flex-wrap pt-6 pb-1">
    <NuxtLink to="/" class="self-start flex items-center gap-3 transition-opacity hover:opacity-80">
      <img
        src="https://static.ietf.org/logos/ietf-square-inverted.svg"
        alt="IETF"
        class="w-[34px] h-[34px] flex-shrink-0" />
      <div>
        <div class="font-bold text-sm text-text leading-tight">Side Meetings</div>
        <div class="text-[11px] text-text-faint font-medium">Private room</div>
      </div>
    </NuxtLink>
    <div
      v-if="headerMeeting"
      class="flex items-center gap-2.5 bg-surface border border-border rounded-[11px] px-3 py-2">
      <div class="w-[30px] h-[30px] rounded-lg bg-accent-weak text-accent flex items-center justify-center font-bold text-xs font-mono flex-shrink-0">
        {{ headerMeeting.num }}
      </div>
      <div>
        <div class="text-[13px] font-bold text-text leading-tight">{{ meetingLabel(headerMeeting.num) }}</div>
        <div class="text-[11px] text-text-dim">{{ headerMeeting.city }}, {{ headerMeeting.country }}</div>
      </div>
    </div>
  </header>

  <div class="w-full max-w-[1100px] flex-1 mt-6">
    <!-- Loading / not found -->
    <div v-if="status === 'loading'" class="py-20 text-center text-text-dim">Loading…</div>
    <div v-else-if="status === 'notfound'" class="py-20 text-center text-text-dim">
      <p>This room could not be found.</p>
      <p class="text-[12.5px] text-text-faint mt-1">Check the link you were given.</p>
    </div>
    <div v-else-if="status === 'error'" class="py-20 text-center text-text-dim">
      <p>{{ loadError || 'Something went wrong while loading this room.' }}</p>
      <button class="mt-3 btn-secondary" @click="load()">Try again</button>
    </div>

    <!-- Passcode prompt -->
    <div v-else-if="status === 'locked'" class="w-full max-w-[400px] mx-auto mt-6">
      <form class="card p-7 !rounded-2xl text-center" @submit.prevent="unlock">
        <div class="w-12 h-12 rounded-full mx-auto mb-4 bg-accent-weak text-accent flex items-center justify-center">
          <Lock class="w-5 h-5" />
        </div>
        <h1 class="text-[19px] font-extrabold text-text tracking-tight">Passcode required</h1>
        <p class="text-[13px] text-text-dim mt-1.5 leading-relaxed">
          Enter the passcode you were given to view this room's schedule and book a side meeting.
        </p>
        <input
          v-model="passcodeInput"
          type="password"
          autocomplete="off"
          class="form-input mt-5 text-center font-mono"
          placeholder="Passcode"
          autofocus />
        <p v-if="passcodeError" class="text-[12.5px] text-bad mt-2">{{ passcodeError }}</p>
        <button
          type="submit"
          class="btn-primary w-full justify-center mt-4"
          :disabled="!passcodeInput.trim() || unlocking">
          <KeyRound class="w-4 h-4" /> {{ unlocking ? 'Checking…' : 'Continue' }}
        </button>
      </form>
    </div>

    <!-- Room -->
    <template v-else-if="status === 'ready' && room && meeting">
      <!-- Room heading -->
      <div class="flex items-start justify-between gap-4 flex-wrap mb-5">
        <div class="min-w-0">
          <div class="flex items-center gap-2.5 flex-wrap">
            <span class="w-3 h-3 rounded-full flex-shrink-0" :style="{ background: roomHex }"></span>
            <h1 class="text-[26px] font-extrabold text-text tracking-tight">{{ room.name }}</h1>
            <span class="inline-flex items-center gap-1 text-[11px] leading-none font-bold text-warn border border-warn/30 px-2 py-1 rounded-full">
              <Lock class="w-3 h-3 flex-shrink-0" />
              <span class="translate-y-px">Private room</span>
            </span>
          </div>
          <div class="text-[14px] text-text-dim mt-1">
            {{ meetingLabel(meeting.num) }} · {{ meeting.city }}, {{ meeting.country }} ·
            {{ formatDateRange(meeting.startDate, meeting.endDate) }}
          </div>
          <p v-if="room.description" class="text-[13px] text-text-dim mt-2.5 max-w-[640px] leading-relaxed">
            {{ room.description }}
          </p>
          <div class="flex items-center gap-x-4 gap-y-1.5 flex-wrap mt-3 text-[12.5px] text-text-faint">
            <span class="inline-flex items-center gap-1.5">
              <Users class="w-3.5 h-3.5" /> Capacity <b class="font-bold text-text">{{ room.capacity }}</b>
            </span>
            <span v-for="(group, gi) in roomHours" :key="gi" class="inline-flex items-center gap-1.5">
              <Clock v-if="gi === 0" class="w-3.5 h-3.5" />
              <span v-if="group.label" class="font-semibold">{{ group.label }}</span>
              <span class="font-mono text-text-soft">{{ group.ranges.join(', ') }}</span>
            </span>
          </div>
        </div>

        <div v-if="view === 'schedule'" class="flex flex-col items-stretch sm:items-end gap-1.5 w-full sm:w-auto">
          <div class="flex items-center gap-2">
            <NuxtLink to="/manage" class="btn-secondary text-text justify-center flex-1 sm:flex-initial">
              <ClipboardList class="w-4 h-4" /> Manage
            </NuxtLink>
            <button
              v-if="!bookingDisabledReason"
              class="btn-primary justify-center flex-1 sm:flex-initial"
              @click="startBooking">
              <Plus class="w-4 h-4" /> Book this room
            </button>
            <button
              v-else
              class="btn-primary justify-center flex-1 sm:flex-initial opacity-50 cursor-not-allowed"
              disabled>
              <Plus class="w-4 h-4" /> Book this room
            </button>
          </div>
          <p v-if="bookingDisabledReason" class="text-[11.5px] text-text-faint sm:text-right">
            {{ bookingDisabledReason }}
          </p>
          <p v-if="!auth.isAuthenticated && !bookingDisabledReason" class="text-[11.5px] text-text-faint sm:text-right">
            You'll be asked to sign in first.
          </p>
        </div>
      </div>

      <!-- ── Schedule ─────────────────────────────────────────────────────── -->
      <template v-if="view === 'schedule'">
        <div class="flex items-center justify-between gap-3 flex-wrap mb-3">
          <div class="text-[13px] font-bold text-text">Schedule</div>
          <div class="flex items-center gap-1 bg-surface border border-border rounded-xl p-1">
            <button
              v-for="opt in tzOptions"
              :key="opt.key"
              class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap"
              :class="tzMode === opt.key ? 'bg-accent text-accent-text' : 'text-text-dim hover:text-text'"
              @click="tzMode = opt.key">
              {{ opt.label }}
            </button>
          </div>
        </div>
        <div class="card overflow-hidden !rounded-2xl">
          <PublicScheduleGrid
            :meeting="meeting"
            :bookings="bookings"
            :timezone="activeTz"
            :room-color-map="roomColorMap"
            @booking-click="openBooking"
            @calendar-click="downloadBookingIcs" />
        </div>
        <p class="text-[11.5px] text-text-faint mt-2">Times shown in {{ activeTz }}.</p>
      </template>

      <!-- ── Booking flow ─────────────────────────────────────────────────── -->
      <template v-else>
        <!-- Stepper -->
        <div class="w-full max-w-[560px] mx-auto flex items-center pb-6">
          <template v-for="(label, i) in STEPS" :key="i">
            <div class="flex items-center gap-2.5 min-w-0">
              <div
                class="w-7 h-7 rounded-full flex items-center justify-center text-[12.5px] font-bold flex-shrink-0 border transition-all"
                :class="i <= step - 1 ? 'bg-accent text-accent-text border-accent' : 'bg-s2 text-text-faint border-border'">
                <Check v-if="i < step - 1" class="w-3.5 h-3.5" :stroke-width="3" />
                <span v-else>{{ i + 1 }}</span>
              </div>
              <div
                class="text-[12.5px] whitespace-nowrap truncate"
                :class="[
                  i === step - 1 ? 'font-bold text-text' : i < step - 1 ? 'font-semibold text-text-dim' : 'font-semibold text-text-faint',
                  i === step - 1 ? '' : 'hidden sm:block',
                ]">
                {{ label }}
              </div>
            </div>
            <div
              v-if="i < STEPS.length - 1"
              class="flex-1 h-0.5 min-w-[12px] mx-2 sm:mx-3 rounded-sm"
              :class="i < step - 1 ? 'bg-accent' : 'bg-border'"></div>
          </template>
        </div>

        <!-- Step 1: Pick a time -->
        <div v-if="step === 1">
          <button
            class="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-dim hover:text-text mb-4 transition-colors"
            @click="view = 'schedule'">
            <ChevronLeft class="w-4 h-4" /> Back to the schedule
          </button>

          <div class="card overflow-hidden !rounded-2xl">
            <div class="px-5 py-4 border-b border-border bg-s2 flex items-center gap-3.5 flex-wrap">
              <div class="text-[12.5px] font-semibold text-text-dim">Side Meeting length</div>
              <div class="flex gap-2">
                <button
                  v-for="d in [60, 90, 120]"
                  :key="d"
                  class="px-3.5 py-2 rounded-lg text-[13px] font-semibold border transition-colors"
                  :class="duration === d ? 'bg-accent text-accent-text border-accent' : 'bg-surface text-text-dim border-border-strong hover:text-text'"
                  @click="duration = d">
                  {{ d }} min
                </button>
              </div>
              <div class="flex-1"></div>
              <div class="text-xs text-right leading-relaxed">
                <span class="text-text">All times are in the <b class="font-bold">{{ meeting.timezone }}</b> timezone</span><br>
                <span class="text-text-faint">Pick any open slot below</span>
              </div>
            </div>

            <div v-if="loadingSlots" class="py-10 text-center text-text-dim text-sm">Loading availability…</div>
            <div v-else class="overflow-x-auto">
              <div class="grid min-w-[760px]" :style="`grid-template-columns: repeat(${meetingDays.length}, minmax(150px, 1fr));`">
                <div
                  v-for="(day, di) in meetingDays"
                  :key="day.date"
                  class="px-3 py-4"
                  :class="di < meetingDays.length - 1 ? 'border-r border-s3' : ''">
                  <div class="text-center pb-3 border-b border-s3 mb-3">
                    <div class="text-[15px] font-bold text-text">{{ day.weekday }}</div>
                    <div class="text-[11px] text-text-dim">{{ day.dateLabel }}</div>
                  </div>
                  <div v-if="getAvailableSlots(day).length" class="flex flex-col gap-1.5">
                    <button
                      v-for="slot in getAvailableSlots(day)"
                      :key="slot.value"
                      class="w-full px-2.5 py-2 rounded-lg text-[12.5px] font-semibold font-mono bg-s2 text-text border border-border-strong flex items-center justify-center gap-2 transition-colors hover:bg-accent-weak hover:border-accent"
                      :title="slot.noSupport ? supportWarning : ''"
                      @click="selectSlot(day, slot)">
                      <span class="w-[7px] h-[7px] rounded-full flex-shrink-0" :class="slot.noSupport ? 'bg-warn' : 'bg-ok'"></span>
                      {{ slot.label }}–{{ minutesToTime(slot.value + duration) }}
                    </button>
                  </div>
                  <div v-else class="text-center text-xs text-text-faint py-5">No open {{ duration }} min slots</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Step 2: Details -->
        <div v-else-if="step === 2" class="w-full max-w-[680px] mx-auto">
          <button
            class="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-dim hover:text-text mb-4 transition-colors"
            @click="step = 1">
            <ChevronLeft class="w-4 h-4" /> Pick a different time
          </button>

          <div
            class="flex items-center gap-3.5 px-[18px] py-[15px] rounded-[13px] bg-accent-weak border"
            :class="selectedNoSupport ? 'mb-2.5' : 'mb-5'"
            style="border-color: color-mix(in srgb, var(--accent) 40%, transparent)">
            <div class="w-10 h-10 rounded-[10px] flex-shrink-0 bg-accent text-accent-text flex items-center justify-center">
              <Calendar class="w-5 h-5" />
            </div>
            <div>
              <div class="text-[15px] font-bold text-text">
                {{ selectedDay?.fullLabel }} · {{ minutesToTime(selectedStartsAt) }}–{{ minutesToTime(selectedStartsAt + duration) }}
                <span class="font-medium" style="color: color-mix(in srgb, var(--accent) 70%, var(--text-dim))">({{ meeting.timezone }})</span>
              </div>
              <div class="text-[12.5px]" style="color: color-mix(in srgb, var(--accent) 70%, var(--text-dim))">
                {{ room.name }}
              </div>
            </div>
          </div>

          <div
            v-if="selectedNoSupport"
            class="flex items-center gap-2.5 px-[18px] py-2.5 rounded-[11px] mb-5 text-[12.5px] font-semibold text-warn border border-warn/30"
            style="background: color-mix(in srgb, var(--warn) 14%, transparent)">
            <TriangleAlert class="w-4 h-4 flex-shrink-0" />
            {{ supportWarning }}
          </div>

          <form class="card p-6 flex flex-col gap-[18px] !rounded-2xl" @submit.prevent="submit">
            <div>
              <label class="form-label">Organizer</label>
              <div class="flex items-center gap-2.5 bg-s2 border border-border rounded-lg pl-3.5 pr-2 py-2.5">
                <div class="w-7 h-7 rounded-full flex-shrink-0 bg-accent text-accent-text flex items-center justify-center font-bold text-xs">{{ userInitials }}</div>
                <div class="flex-1 min-w-0">
                  <div class="text-[13px] font-semibold text-text flex items-center gap-1.5">
                    {{ auth.user?.name }}
                    <span class="text-[10px] font-bold text-accent bg-accent-weak px-1.5 py-px rounded">You</span>
                  </div>
                  <div class="text-xs text-text-dim font-mono truncate">{{ auth.user?.email }}</div>
                </div>
              </div>
            </div>

            <div>
              <label class="form-label">Title <span class="text-bad">*</span></label>
              <input v-model="details.title" type="text" class="form-input" placeholder="e.g. Design team sync" required />
            </div>
            <div>
              <label class="form-label">Description <span class="text-bad">*</span></label>
              <textarea
                v-model="details.description"
                rows="3"
                class="form-input resize-y leading-relaxed"
                style="min-height: 76px"
                placeholder="What is this side meeting about?"
                required></textarea>
            </div>

            <div>
              <label class="form-label">Custom video tool link <span class="text-text-faint font-normal">· optional</span></label>
              <input v-model="details.videoLink" type="url" class="form-input font-mono text-xs" placeholder="https://…" />
              <div class="text-[11.5px] text-text-faint mt-1.5">
                If left empty, the room's default {{ room.videoLinkName || 'video' }} link is used.
              </div>
            </div>

            <div>
              <label class="form-label">Additional co-organizers <span class="text-text-faint font-normal">· optional</span></label>
              <div v-if="details.coOrganizers.length" class="flex flex-col gap-2 mb-2.5">
                <div
                  v-for="(co, i) in details.coOrganizers"
                  :key="i"
                  class="flex items-center gap-2.5 rounded-lg bg-s2 border border-border pl-3.5 pr-2 py-2">
                  <div class="flex-1 min-w-0">
                    <div class="text-[13px] font-semibold text-text truncate">{{ co.name }}</div>
                    <div v-if="co.email" class="text-xs text-text-dim font-mono truncate">{{ co.email }}</div>
                  </div>
                  <button
                    type="button"
                    title="Remove"
                    class="w-6 h-6 flex-shrink-0 rounded-[7px] bg-s3 text-text-dim hover:text-bad flex items-center justify-center transition-colors"
                    @click="details.coOrganizers.splice(i, 1)">
                    <X class="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div class="flex flex-col sm:flex-row gap-2">
                <input v-model="newCoName" type="text" class="form-input" placeholder="Name" @keydown.enter.prevent="addCo" />
                <input v-model="newCoEmail" type="email" class="form-input font-mono text-xs" placeholder="Email" @keydown.enter.prevent="addCo" />
                <button type="button" class="btn-secondary justify-center flex-shrink-0" @click="addCo">Add</button>
              </div>
            </div>

            <div class="flex items-center justify-between gap-2.5 pt-[18px] border-t border-border">
              <button type="button" class="btn-secondary text-text-dim" @click="step = 1">Back</button>
              <button type="submit" class="btn-primary" :disabled="!canSubmit || submitting">
                <ArrowRight class="w-4 h-4" /> {{ submitting ? 'Booking…' : 'Book side meeting' }}
              </button>
            </div>
          </form>
        </div>

        <!-- Step 3: Confirmation -->
        <div v-else-if="step === 3" class="w-full max-w-[600px] mx-auto">
          <div class="text-center mb-6">
            <div class="w-16 h-16 rounded-full mx-auto mb-[18px] flex items-center justify-center" style="background: color-mix(in srgb, var(--ok) 18%, transparent); color: var(--ok);">
              <Check class="w-8 h-8" :stroke-width="2.6" />
            </div>
            <h2 class="text-[26px] font-extrabold text-text tracking-tight">Side meeting booked</h2>
            <p class="text-sm text-text-dim mt-2 leading-relaxed">
              Your side meeting is confirmed. We've sent the details and a calendar invite to
              <span class="text-text font-semibold">{{ auth.user?.email }}</span><template v-if="details.coOrganizers.length"> and your co-organizers</template>.
            </p>
          </div>

          <div class="card p-[22px] !rounded-2xl">
            <div class="flex items-center justify-between gap-3 mb-4">
              <div class="text-[15px] font-bold text-text">{{ submitted?.title }}</div>
              <AdminStatusBadge state="confirmed" />
            </div>
            <div class="flex flex-col gap-3.5">
              <div>
                <p class="text-[11px] font-semibold text-text-faint uppercase tracking-wide">When</p>
                <div class="text-[13.5px] font-semibold text-text mt-0.5">
                  {{ selectedDay?.fullLabel }} · {{ minutesToTime(selectedStartsAt) }}–{{ minutesToTime(selectedStartsAt + duration) }}
                  <span class="font-medium text-text-faint">({{ meeting.timezone }})</span>
                </div>
              </div>
              <div>
                <p class="text-[11px] font-semibold text-text-faint uppercase tracking-wide">Video link</p>
                <div class="text-[12.5px] text-text-dim font-mono mt-0.5 break-all">
                  {{ details.videoLink || `Room default (${room.videoLinkName || 'video'})` }}
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-center gap-2.5 mt-5 flex-wrap">
            <button class="btn-primary" @click="backToSchedule">
              <CalendarDays class="w-4 h-4" /> Back to the room schedule
            </button>
            <NuxtLink to="/manage" class="btn-secondary">
              <Eye class="w-4 h-4" /> View my side meetings
            </NuxtLink>
          </div>
        </div>
      </template>
    </template>
  </div>

  <!-- Booking detail modal -->
  <AdminModal v-model="modalOpen" :title="active?.title || 'Side meeting'" size="md" :close-on-overlay="true">
    <div v-if="active" class="px-6 py-5 flex flex-col gap-4">
      <div>
        <p class="text-[11px] font-semibold text-text-faint uppercase tracking-wide">When</p>
        <div class="text-sm font-semibold text-text mt-0.5">{{ activeWhen.day }}</div>
        <div class="mt-0.5 flex items-baseline gap-2 flex-wrap font-mono">
          <span class="text-xl font-bold text-text">{{ activeWhen.range }}</span>
          <span class="text-xs text-text-dim">({{ activeTz }})</span>
        </div>
      </div>
      <div v-if="active.description">
        <p class="text-[11px] font-semibold text-text-faint uppercase tracking-wide">Description</p>
        <p class="text-sm text-text mt-1 leading-relaxed whitespace-pre-line">{{ active.description }}</p>
      </div>
      <div>
        <p class="text-[11px] font-semibold text-text-faint uppercase tracking-wide">Organizers</p>
        <div class="text-sm text-text mt-1">
          {{ active.organizerName }}
          <span v-if="active.organizerEmail" class="text-text-dim font-mono text-xs ml-1">{{ active.organizerEmail }}</span>
        </div>
        <div v-for="co in active.coOrganizers || []" :key="co.email || co.name" class="text-sm text-text mt-0.5">
          {{ co.name }}
          <span v-if="co.email" class="text-text-dim font-mono text-xs ml-1">{{ co.email }}</span>
        </div>
      </div>
    </div>
    <template #footer>
      <div class="flex flex-col sm:flex-row justify-center gap-2 px-6 py-4 border-t border-border">
        <button class="btn-secondary justify-center" @click="modalOpen = false">
          <X class="w-4 h-4" /> Close
        </button>
        <button class="btn justify-center" style="background: #38bdf8; color: #052338" @click="downloadBookingIcs(active)">
          <CalendarPlus class="w-4 h-4" /> Add to calendar
        </button>
        <a v-if="active?.videoLinkUrl" :href="active.videoLinkUrl" target="_blank" rel="noopener" class="btn-primary justify-center">
          <Video class="w-4 h-4" /> Join Meeting Call
        </a>
        <button v-else class="btn-secondary justify-center opacity-50 cursor-not-allowed" disabled>
          <Video class="w-4 h-4" /> Link not available
        </button>
      </div>
    </template>
  </AdminModal>
</template>

<script setup lang="ts">
import {
  Lock, KeyRound, Users, Clock, Plus, Check, ChevronLeft, Calendar, CalendarDays,
  CalendarPlus, TriangleAlert, ArrowRight, X, Eye, Video, ClipboardList
} from '@lucide/vue'

// Private rooms live at /<meeting num>/<slug>. Static routes (/admin/…,
// /manage/…) always take precedence over this dynamic one.
definePageMeta({ layout: 'request' })

// Private rooms shouldn't end up in search results.
useHead({ meta: [{ name: 'robots', content: 'noindex, nofollow' }] })

const route = useRoute()
const auth = useAuthStore()
const toast = useToastStore()
const { minutesToTime, getMeetingDays, formatDateRange } = useTemporal()

const num = computed(() => String(route.params.num))
const slug = computed(() => String(route.params.slug))
const apiBase = computed(
  () => `/private/rooms/${encodeURIComponent(num.value)}/${encodeURIComponent(slug.value)}`
)

const ROOM_COLORS: Record<string, string> = {
  sky: '#38bdf8', yellow: '#fbbf24', purple: '#a78bfa', emerald: '#34d399', indigo: '#818cf8',
}

// ── Loading + passcode ──────────────────────────────────────────────────────
type Status = 'loading' | 'notfound' | 'error' | 'locked' | 'ready'
const status = ref<Status>('loading')
const loadError = ref('')
const meeting = ref<any>(null)
const room = ref<any>(null)
const bookings = ref<any[]>([])
// Minimal meeting info shown alongside the passcode prompt.
const lockedMeeting = ref<any>(null)
const headerMeeting = computed(() => meeting.value || lockedMeeting.value)

// The passcode is remembered for the browser tab (sessionStorage) so it
// survives the sign-in round trip and page reloads, but not beyond.
const passcode = ref('')
const passcodeInput = ref('')
const passcodeError = ref('')
const unlocking = ref(false)

const storageKey = computed(() => `room-passcode:${num.value}/${slug.value}`)
function readStoredPasscode() {
  try {
    return sessionStorage.getItem(storageKey.value) || ''
  } catch {
    return ''
  }
}
function storePasscode(value: string) {
  try {
    if (value) sessionStorage.setItem(storageKey.value, value)
    else sessionStorage.removeItem(storageKey.value)
  } catch {
    // storage unavailable — the passcode just won't be remembered
  }
}

function passcodeHeaders(): Record<string, string> {
  // URI-encoded so any character survives as a header value; the server decodes.
  return passcode.value ? { 'x-room-passcode': encodeURIComponent(passcode.value) } : {}
}

function errorStatus(e: any): number {
  return e?.statusCode ?? e?.response?.status ?? 0
}

async function load(opts: { quiet?: boolean } = {}) {
  if (!opts.quiet) status.value = 'loading'
  try {
    const data = await useApiFetch<any>(apiBase.value, { headers: passcodeHeaders() })
    if (data.locked) {
      lockedMeeting.value = data.meeting
      status.value = 'locked'
      return
    }
    meeting.value = data.meeting
    room.value = data.room
    bookings.value = data.bookings
    status.value = 'ready'
    storePasscode(passcode.value)
  } catch (e: any) {
    const code = errorStatus(e)
    if (code === 404) {
      status.value = 'notfound'
    } else if (code === 401 || code === 403 || code === 429) {
      // Wrong (or stale remembered) passcode: ask again.
      passcodeError.value = code === 403 ? 'Incorrect passcode' : e?.data?.message || 'Passcode required'
      passcode.value = ''
      storePasscode('')
      status.value = 'locked'
    } else {
      loadError.value = e?.data?.message || ''
      status.value = 'error'
    }
  }
}

async function unlock() {
  const value = passcodeInput.value.trim()
  if (!value) return
  unlocking.value = true
  passcodeError.value = ''
  passcode.value = value
  await load({ quiet: true })
  unlocking.value = false
  if (status.value === 'ready') passcodeInput.value = ''
}

useHead(() => ({
  title: room.value ? `${room.value.name} | Side Meetings` : 'Private room | Side Meetings'
}))

// ── Room presentation ───────────────────────────────────────────────────────
const roomHex = computed(() => ROOM_COLORS[room.value?.color] || '#2dd4bf')
const roomColorMap = computed<Record<string, string>>(() =>
  room.value ? { [room.value.id]: roomHex.value } : {}
)

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// Opening hours grouped by runs of consecutive days with identical windows
// (same presentation as the room cards in the request flow).
const roomHours = computed(() => {
  const avail = Array.isArray(room.value?.availability) ? room.value.availability : []
  const groups: { key: string; days: number[]; windows: { s: number; e: number }[] }[] = []
  for (let day = 0; day < 5; day++) {
    const windows = (Array.isArray(avail[day]) ? avail[day] : [])
      .filter((w: any) => typeof w?.s === 'number' && typeof w?.e === 'number' && w.e > w.s)
      .sort((a: any, b: any) => a.s - b.s)
    if (!windows.length) continue
    const key = windows.map((w: any) => `${w.s}-${w.e}`).join('|')
    const prev = groups[groups.length - 1]
    if (prev && prev.key === key && prev.days[prev.days.length - 1] === day - 1) prev.days.push(day)
    else groups.push({ key, days: [day], windows })
  }
  const showLabels = !(groups.length === 1 && groups[0].days.length === 5)
  return groups.map((g) => {
    const first = WEEKDAYS[g.days[0]].slice(0, 3)
    const last = WEEKDAYS[g.days[g.days.length - 1]].slice(0, 3)
    return {
      label: showLabels ? (first === last ? first : `${first}–${last}`) : '',
      ranges: g.windows.map((w) => `${minutesToTime(w.s)}–${minutesToTime(w.e)}`),
    }
  })
})

// ── Timezone ────────────────────────────────────────────────────────────────
const tzMode = ref<'meeting' | 'local' | 'utc'>('meeting')
const localTz = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
})()
const tzOptions = [
  { key: 'meeting' as const, label: 'Meeting time' },
  { key: 'local' as const, label: 'My time' },
  { key: 'utc' as const, label: 'UTC' },
]
const activeTz = computed(() => {
  if (tzMode.value === 'local') return localTz
  if (tzMode.value === 'utc') return 'UTC'
  return meeting.value?.timezone || 'UTC'
})

// ── Booking detail modal ────────────────────────────────────────────────────
const active = ref<any>(null)
const modalOpen = ref(false)
function openBooking(b: any) {
  active.value = b
  modalOpen.value = true
}
const activeWhen = computed(() => {
  if (!active.value) return { day: '', range: '' }
  try {
    const zdt = Temporal.Instant.from(active.value.startsAt).toZonedDateTimeISO(activeTz.value)
    const startMin = zdt.hour * 60 + zdt.minute
    return {
      day: `${WEEKDAYS[zdt.dayOfWeek - 1]}, ${MONTHS[zdt.month - 1]} ${zdt.day}, ${zdt.year}`,
      range: `${minutesToTime(startMin)}–${minutesToTime(startMin + active.value.duration)}`,
    }
  } catch {
    return { day: '', range: '' }
  }
})

// ── Booking flow ────────────────────────────────────────────────────────────
// Private rooms skip approvals, meeting type/areas, the minimum notice and the
// inter-meeting buffer, but the meeting's submission window still applies.
const view = ref<'schedule' | 'book'>('schedule')
const STEPS = ['Pick a time', 'Meeting details', 'Confirmation']
const step = ref(1)

function submissionWindowReason(m: any): string {
  if (!m?.allowRequestsFrom) return 'Booking is not open yet for this meeting'
  try {
    const now = Temporal.Now.instant()
    if (Temporal.Instant.compare(now, Temporal.Instant.from(m.allowRequestsFrom)) < 0) {
      return "Booking hasn't opened yet for this meeting"
    }
    const endInstant = Temporal.PlainDate.from(m.endDate)
      .toZonedDateTime({ timeZone: m.timezone || 'UTC', plainTime: Temporal.PlainTime.from('23:59:59') })
      .toInstant()
    if (Temporal.Instant.compare(now, endInstant) > 0) return 'This meeting has ended'
  } catch {
    return 'Booking is not open'
  }
  return ''
}

// Admins may book outside the submission window (mirrors the server).
const bookingDisabledReason = computed(() =>
  auth.isAdmin ? '' : submissionWindowReason(meeting.value)
)

function startBooking() {
  if (!auth.isAuthenticated) {
    navigateTo(`/login?returnTo=${encodeURIComponent(route.fullPath)}`)
    return
  }
  view.value = 'book'
  step.value = 1
  fetchSlots()
}

function backToSchedule() {
  resetDetails()
  view.value = 'schedule'
  step.value = 1
}

const duration = ref(60)
const slots = ref<Record<number, number[]>>({})
const loadingSlots = ref(false)
const selectedDay = ref<any>(null)
const selectedStartsAt = ref(0)

const meetingDays = computed(() => {
  if (!meeting.value) return []
  return getMeetingDays(meeting.value).map((day) => {
    const pd = Temporal.PlainDate.from(day.date)
    return {
      ...day,
      weekday: WEEKDAYS[pd.dayOfWeek - 1],
      fullLabel: `${WEEKDAYS[pd.dayOfWeek - 1]} ${pd.day}`,
      dateLabel: `${MONTHS[pd.month - 1]} ${pd.day}, ${pd.year}`,
    }
  })
})

function isNoSupport(startMinutes: number) {
  const cutoff = meeting.value?.supportUntil
  return !!cutoff && startMinutes >= cutoff
}
const selectedNoSupport = computed(() => isNoSupport(selectedStartsAt.value))
const supportWarning = computed(
  () =>
    `Secretariat and AV teams will be unavailable after ${minutesToTime(meeting.value?.supportUntil ?? 0)} for support with technical difficulties.`
)

function getAvailableSlots(day: { offset: number }) {
  return (slots.value[day.offset] || []).map((m: number) => ({
    value: m,
    label: minutesToTime(m),
    noSupport: isNoSupport(m),
  }))
}

async function fetchSlots() {
  loadingSlots.value = true
  try {
    const data = await useApiFetch<{ slots: Record<number, number[]> }>(
      `${apiBase.value}/slots?duration=${duration.value}`,
      { headers: passcodeHeaders() }
    )
    slots.value = data.slots
  } catch (e: any) {
    slots.value = {}
    toast.show(e?.data?.message || 'Failed to load availability', 'bad')
  } finally {
    loadingSlots.value = false
  }
}

watch(duration, () => {
  if (view.value === 'book') fetchSlots()
})

function selectSlot(day: any, slot: { value: number }) {
  selectedDay.value = day
  selectedStartsAt.value = slot.value
  step.value = 2
}

const details = reactive({
  title: '',
  description: '',
  videoLink: '',
  coOrganizers: [] as { name: string; email: string }[],
})
const newCoName = ref('')
const newCoEmail = ref('')
const submitting = ref(false)
const submitted = ref<any>(null)

function resetDetails() {
  Object.assign(details, { title: '', description: '', videoLink: '', coOrganizers: [] })
  newCoName.value = ''
  newCoEmail.value = ''
  submitted.value = null
}

const userInitials = computed(() =>
  (auth.user?.name || '').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
)

const canSubmit = computed(() => !!(details.title.trim() && details.description.trim()))

function addCo() {
  if (newCoName.value && newCoEmail.value) {
    details.coOrganizers.push({ name: newCoName.value, email: newCoEmail.value })
    newCoName.value = ''
    newCoEmail.value = ''
  }
}

async function submit() {
  if (!canSubmit.value || submitting.value) return
  submitting.value = true
  try {
    const tz = meeting.value.timezone || 'UTC'
    const dt = Temporal.PlainDate.from(selectedDay.value.date).toPlainDateTime({
      hour: Math.floor(selectedStartsAt.value / 60),
      minute: selectedStartsAt.value % 60,
    })
    const startsAt = dt.toZonedDateTime(tz).toInstant().toString()

    submitted.value = await useApiFetch(`${apiBase.value}/bookings`, {
      method: 'POST',
      headers: passcodeHeaders(),
      body: {
        startsAt,
        duration: duration.value,
        title: details.title.trim(),
        description: details.description.trim(),
        videoLinkUrl: details.videoLink.trim() || null,
        coOrganizers: details.coOrganizers,
      },
    })
    step.value = 3
    // Refresh the schedule so the new booking shows up behind the confirmation.
    load({ quiet: true })
  } catch (e: any) {
    toast.show(e?.data?.message || 'Failed to book the room. Please try again.', 'bad')
    // The slot may have just been taken — refresh what's available.
    if (errorStatus(e) === 409) {
      step.value = 1
      fetchSlots()
    }
  } finally {
    submitting.value = false
  }
}

// ── Init ────────────────────────────────────────────────────────────────────
async function init() {
  status.value = 'loading'
  view.value = 'schedule'
  passcodeError.value = ''
  passcode.value = readStoredPasscode()
  await load()
}

watch(() => [route.params.num, route.params.slug], init)

onMounted(() => {
  // Viewing doesn't require an account; signing in is only needed to book.
  if (!auth.user) auth.fetchMe()
  init()
})
</script>
