import { createApp } from 'vue'
import './styles/tokens.css'
import './styles/raised.css'
import './styles/base.css'
import './styles/patterns.css'
import App from './App.vue'
import { migrateStorage } from './storage'

migrateStorage()
createApp(App).mount('#app')
