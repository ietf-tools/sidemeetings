<template>
  <div class="w-full max-w-sm mx-auto">
    <div class="card p-8 text-center">
      <div class="flex items-center justify-center mb-6">
        <img
          src="https://static.ietf.org/logos/ietf-square-inverted.svg"
          alt="IETF"
          class="w-12 h-12 flex-shrink-0 mr-3" />
        <div class="text-left">
          <div class="text-lg font-bold text-text">Side Meetings</div>
          <div class="text-xs text-text-dim">IETF Meeting System</div>
        </div>
      </div>

      <p class="text-sm text-text-dim mb-6">You must be logged in to continue.</p>

      <!-- TEMPORARY: remove once the Datatracker OIDC provider is retired. -->
      <a
        :href="config.public.apiUrl + '/auth/login2' + returnQuery"
        class="btn-primary w-full flex items-center justify-center gap-2 py-3 text-base">
        <LogIn class="w-5 h-5" />
        Sign in with Datatracker
      </a>

      <div class="flex items-center gap-3 my-4">
        <div class="flex-1 h-px bg-border"></div>
        <span class="text-xs text-text-faint uppercase">or</span>
        <div class="flex-1 h-px bg-border"></div>
      </div>
      <!-- END TEMPORARY -->

      <a
        :href="config.public.apiUrl + '/auth/login' + returnQuery"
        class="btn-primary w-full flex items-center justify-center gap-2 py-3 text-base">
        <LogIn class="w-5 h-5" />
        Sign in with an IETF account
      </a>

      <p class="text-xs text-text-faint mt-6">Access is restricted to IETF participants</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { LogIn } from '@lucide/vue'

definePageMeta({ layout: 'auth' })

const config = useRuntimeConfig()
const route = useRoute()

// Optional page to come back to after signing in (e.g. a private room). The
// backend only honours same-site relative paths.
const returnQuery = computed(() => {
  const r = route.query.returnTo
  return typeof r === 'string' && r.startsWith('/') && !r.startsWith('//')
    ? `?returnTo=${encodeURIComponent(r)}`
    : ''
})
</script>
