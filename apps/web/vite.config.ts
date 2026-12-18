import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin, ViteDevServer } from 'vite'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const sampleFixtures: Plugin = {
  name: 'sample-fixtures-only',
  configResolved(config) {
    const root = config.root
    const fixturesDir = resolve(root, '../../fixtures')
    const outDir = resolve(root, config.build.outDir)
    Object.assign(sampleFixturesState, { fixturesDir, outDir })
  },
  configureServer(server: ViteDevServer) {
    server.middlewares.use((req, res, next) => {
      const name = req.url === '/analyze.mock.json' ? 'analyze.mock.json'
        : req.url === '/analyze.partial.json' ? 'analyze.partial.json' : null
      if (!name) { next(); return }
      res.setHeader('Content-Type', 'application/json')
      res.statusCode = 200
      res.end(readSampleFixture(name))
    })
  },
  closeBundle() {
    mkdirSync(sampleFixturesState.outDir, { recursive: true })
    for (const name of ['analyze.mock.json', 'analyze.partial.json']) {
      writeFileSync(resolve(sampleFixturesState.outDir, name), readSampleFixture(name))
    }
  },
}

const sampleFixturesState: { fixturesDir: string; outDir: string } = { fixturesDir: '', outDir: '' }

function readSampleFixture(name: string): string {
  return readFileSync(resolve(sampleFixturesState.fixturesDir, name), 'utf8')
    .replace('Unknown means no usable forecast, not safe.', 'Areas with no usable forecast are not counted as clear.')
}

// https://vite.dev/config/
export default defineConfig({
  publicDir: false,
  plugins: [react(), sampleFixtures],
  build: { chunkSizeWarningLimit: 1200 },
})
