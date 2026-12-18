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

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), allowedFixturesPlugin()],
  publicDir: false,
})
