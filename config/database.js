import pg from 'pg'
import 'dotenv/config'

const { Pool } = pg

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Set PGSSL=true for Render's managed PostgreSQL. Local PostgreSQL can
  // use a plain localhost connection.
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
})

pool.on('error', error => {
  console.error('Unexpected PostgreSQL pool error:', error)
})

export default pool
