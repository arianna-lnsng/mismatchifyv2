import express from 'express'
import 'dotenv/config'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pool from './config/database.js'
import mismatchRoute from './routes/mismatchRoute.js'

const app = express()
const projectRoot = dirname(fileURLToPath(import.meta.url))
const distDirectory = resolve(projectRoot, 'views', 'dist')

app.use(express.json({ limit: '1mb' }))
app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }))
app.use('/api/mismatches', mismatchRoute)

// Spotify returns users to this path after authorization. Serve the Vite app
// while preserving /callback in the browser URL for its PKCE handler.
app.get('/callback', (_req, res, next) => {
  res.sendFile(join(distDirectory, 'index.html'), error => {
    if (error) next(error)
  })
})

app.use(express.static(distDirectory))

const createTableSql = `
  CREATE TABLE IF NOT EXISTS mismatches (
    code VARCHAR(32) PRIMARY KEY,
    owner_json JSONB NOT NULL,
    guest_json JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`

const port = Number(process.env.PORT) || 3000

try {
  await pool.query(createTableSql)

  app.listen(port, '0.0.0.0', () => {
    console.log(`Mismatchify listening on port ${port}`)
  })
} catch (error) {
  console.error('Could not initialize PostgreSQL:', error.message)
  process.exit(1)
}
