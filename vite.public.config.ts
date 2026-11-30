import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// The public page (served on the public port): its own entry and its own output directory,
// so none of the full page's code or routes reach that port.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backendUrl = env.BACKEND_URL || 'http://127.0.0.1:8000'
  return {
    root: here('./src/public'),
    publicDir: here('./public'),
    plugins: [vue()],
    build: { outDir: here('./dist-public'), emptyOutDir: true },
    server: {
      port: 5174,
      proxy: { '/api/public': { target: backendUrl } },
    },
  }
})
