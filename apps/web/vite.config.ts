import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const ALLOWED_FIXTURES = ['analyze.mock.json', 'analyze.partial.json'] as const

function allowedFixturesPlugin(): Plugin {
  const fixturesDir = resolve(__dirname, '../../fixtures')
  return {
    name: 'fogahead-allowed-fixtures',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = req.url?.split('?')[0] ?? ''
        const name = cleanUrl.startsWith('/') ? cleanUrl.slice(1) : cleanUrl
        if ((ALLOWED_FIXTURES as readonly string[]).includes(name)) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(readFileSync(resolve(fixturesDir, name), 'utf8'))
          return
        }
        next()
      })
    },
    generateBundle() {
      for (const name of ALLOWED_FIXTURES) {
        this.emitFile({
          type: 'asset',
          fileName: name,
          source: readFileSync(resolve(fixturesDir, name), 'utf8'),
        })
      }
    },
  }
}

function requireApiBaseUrlPlugin(): Plugin {
  return {
    name: 'fogahead-require-api-base-url',
    configResolved(config) {
      if (config.command === 'build' && config.mode === 'production') {
        const apiBaseUrl = process.env.VITE_API_BASE_URL?.trim()
        const allowNoApi = process.env.ALLOW_NO_API === '1'
        if (!apiBaseUrl && !allowNoApi) {
          throw new Error(
            'Missing VITE_API_BASE_URL for production build. Set VITE_API_BASE_URL or pass ALLOW_NO_API=1 to bypass.',
          )
        }
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), allowedFixturesPlugin(), requireApiBaseUrlPlugin()],
  publicDir: false,
  build: { chunkSizeWarningLimit: 1200 },
})
