import { createApp } from 'vue'
import '../styles/tokens.css'
import '../styles/raised.css'
import '../styles/base.css'
import '../styles/patterns.css'
import PublicApp from './PublicApp.vue'
import { reloadOnStaleChunks } from '../staleChunk'

reloadOnStaleChunks()

createApp(PublicApp).mount('#app')
