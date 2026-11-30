<script setup lang="ts">
defineProps<{ summary: string | null }>()
</script>

<template>
  <span class="homelab-title">homelab</span>
  <!-- A fixed slot: the counts after it stay put when the switch appears or hides. -->
  <span class="view-slot"><slot></slot></span>
  <span v-if="summary" class="homelab-counts">{{ summary }}</span>
</template>

<style scoped>
.homelab-title {
  font-family: var(--font-sans);
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--color-text-title);
}

/* Holds the view switch, or keeps its place when the switch is not shown. */
.view-slot {
  display: inline-flex;
  flex: none;
  align-self: center;
  width: 160px;
  height: 24px;
}

.homelab-counts {
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
</style>
