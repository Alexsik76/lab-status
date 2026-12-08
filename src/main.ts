import { createApp } from 'vue'
import './styles/tokens.css'
import './styles/raised.css'
import './styles/base.css'
import './styles/patterns.css'
import App from './App.vue'
import { leaveForPublic } from './site'
import { reloadOnStaleChunks } from './staleChunk'
import { migrateStorage } from './storage'

reloadOnStaleChunks()

migrateStorage()
// The lab's one address is the public page; this one stays as its fallback (see leaveForPublic).
void leaveForPublic().then((left) => {
  if (!left) createApp(App).mount('#app')
})
