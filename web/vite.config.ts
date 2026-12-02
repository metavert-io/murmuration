import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const api = `http://127.0.0.1:${process.env.MURMURATION_API_PORT ?? '4331'}`

/**
 * The project page is the front door at "/"; the sky lives at "/sky".
 * (The Rust server does the same in production.)
 */
function routes() {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    const url = req.url ?? '/'
    const [path, query = ''] = url.split('?')
    const q = query ? `?${query}` : ''
    if (path === '/' || path === '/index.html') req.url = `/about.html${q}`
    else if (path === '/sky' || path === '/sky/') req.url = `/index.html${q}`
    next()
  }
  return {
    name: 'murmuration-routes',
    configureServer(server: { middlewares: { use: (fn: typeof rewrite) => void } }) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server: { middlewares: { use: (fn: typeof rewrite) => void } }) {
      server.middlewares.use(rewrite)
    },
  }
}

export default defineConfig({
  plugins: [routes(), react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.MURMURATION_WEB_PORT ?? 4330),
    strictPort: true,
    proxy: {
      '/api/live': { target: api.replace('http', 'ws'), ws: true },
      '/api': { target: api },
    },
  },
  build: { chunkSizeWarningLimit: 2000 },
})
