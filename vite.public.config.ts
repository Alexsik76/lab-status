import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// The public page: its own entry and its own output directory, deployed to Cloudflare
// (wrangler.jsonc at the root, code in cloudflare/), so none of the full page's code reaches it.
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
 * security policy allows connections to this site itself (its live feed) and to the probe only.
 */
function headersFile(probeUrl: string): Plugin {
  const connect = ["'self'", probeUrl ? new URL(probeUrl).origin : ''].filter(Boolean).join(' ')
  const csp = [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data:",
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
  const probeUrl = httpsUrl(env.SITE_PROBE_URL)
  const backendUrl = env.BACKEND_URL || 'http://127.0.0.1:8000'
  return {
    root: here('./src/public'),
    publicDir: here('./public'),
    plugins: [vue(), headersFile(probeUrl)],
    define: {
      __PUBLIC_SITE__: JSON.stringify({ fullUrl: fullUrl || null, probeUrl: probeUrl || null }),
    },
    build: { outDir: here('./dist-public'), emptyOutDir: true },
    server: {
      port: 5174,
      proxy: { '/api/public': { target: backendUrl } },
    },
  }
})
