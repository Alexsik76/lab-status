import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// The public page: its own entry and its own output directory, deployed to Cloudflare
// (wrangler.jsonc at the root, code in cloudflare/). The lab's pages (src/App.vue) are a chunk of
// their own, fetched only inside the home network (src/public/PublicApp.vue).
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** An https address without credentials, else '' (the feature that needs it stays off). */
function httpsUrl(value: string | undefined): string {
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

/**
 * Response headers of the static files (Workers static assets read `_headers`): the content
 * security policy allows connections to this site itself (its live feed) and, for the lab
 * view, to the home backend's origin (the lab pages' data).
 */
function headersFile(fullUrl: string): Plugin {
  const connect = ["'self'", fullUrl ? new URL(fullUrl).origin : ''].filter(Boolean).join(' ')
  const csp = [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    // The lab view's tiles may carry an icon given as an image address.
    "img-src 'self' data: https:",
    `connect-src ${connect}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'public-headers',
    apply: 'build',
    closeBundle() {
      writeFileSync(
        here('./dist-public/_headers'),
        [
          '/*',
          `  Content-Security-Policy: ${csp}`,
          '  X-Content-Type-Options: nosniff',
          '  Referrer-Policy: no-referrer',
          '  X-Frame-Options: DENY',
          '/',
          '  Cache-Control: no-cache',
          '/index.html',
          '  Cache-Control: no-cache',
          '/assets/*',
          '  Cache-Control: public, max-age=31536000, immutable',
          '',
        ].join('\n'),
      )
    },
  }
}

export default defineConfig(({ mode }) => {
  // Build variables (set in the Cloudflare build settings, not in the repository).
  const env = loadEnv(mode, process.cwd(), '')
  const fullUrl = httpsUrl(env.SITE_FULL_URL)
  const backendUrl = env.BACKEND_URL || 'http://127.0.0.1:8000'
  return {
    root: here('./src/public'),
    publicDir: here('./public'),
    plugins: [vue(), headersFile(fullUrl)],
    define: {
      __PUBLIC_SITE__: JSON.stringify({ fullUrl: fullUrl || null }),
    },
    build: { outDir: here('./dist-public'), emptyOutDir: true },
    server: {
      port: 5174,
      proxy: { '/api/public': { target: backendUrl } },
    },
  }
})
