<script setup lang="ts">
import { t } from '../i18n'
import { ref } from 'vue'
import { useSortable } from '@vueuse/integrations/useSortable'
import type { LabTree } from '../domain/model'
import { useServerOrder } from '../composables/useServerOrder'
import ContainerItem from './ContainerItem.vue'
import MachineItem from './MachineItem.vue'

const props = defineProps<{ tree: LabTree }>()

const { orderedMachines } = useServerOrder(() => props.tree.machines)

const listRef = ref<HTMLUListElement | null>(null)

useSortable(listRef, orderedMachines, {
  animation: 200,
  handle: '.drag-handle',
  ghostClass: 'sortable-ghost',
  chosenClass: 'sortable-chosen',
  dragClass: 'sortable-drag',
})
</script>

<template>
  <ul ref="listRef" class="lab-tree" :aria-label="t().hosts.treeLabel">
    <MachineItem
      v-for="machine in orderedMachines"
      :key="machine.id"
      :machine="machine"
    />
  </ul>

  <section v-if="tree.unplaced.length" class="unplaced">
    <div class="unplaced-header">
      <h2 class="unplaced-title">{{ t().hosts.unplacedTitle }}</h2>
      <p class="unplaced-desc">{{ t().hosts.unplacedDesc }}</p>
    </div>
    <div class="unplaced-grid">
      <ContainerItem
        v-for="container in tree.unplaced"
        :key="container.id"
        :container="container"
      />
    </div>
  </section>
</template>

<style scoped>
.lab-tree {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}

:deep(.sortable-ghost) {
  opacity: 0.35;
  border: 1px dashed var(--color-text-muted) !important;
}

:deep(.sortable-chosen) {
  cursor: grabbing;
}

:deep(.sortable-drag) {
  opacity: 0.95;
  box-shadow: 0 10px 25px var(--color-drag-shadow);
}

.unplaced {
  margin-top: var(--space-xl);
  padding: var(--space-xl) var(--space-xl);
  background: var(--color-bg-tile);
  border: 1px dashed var(--color-border-dashed);
  border-radius: var(--radius-lg);
}

.unplaced-header {
  margin-bottom: var(--space-md);
}

.unplaced-title {
  margin: 0 0 var(--space-2xs) 0;
  font-family: var(--font-sans);
  font-size: var(--text-2xl);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.unplaced-desc {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}

.unplaced-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--space-2xs);
}
</style>
