import { readFileSync } from 'node:fs'
import pg from 'pg'

const { Pool } = pg

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required')
}

function getSslConfig() {
  if (process.env.DB_SSLMODE !== 'require') return false

  return {
    rejectUnauthorized: true,
    // Keep this path static so Vercel's file tracer packages the Supabase CA.
    // Resolve it from this module instead of relying on the function's cwd.
    ca: readFileSync(new URL('../../supabase-ca.crt', import.meta.url), 'utf8'),
  }
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: getSslConfig(),
})

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id BIGSERIAL PRIMARY KEY,
      slug VARCHAR(200) UNIQUE NOT NULL,
      title VARCHAR(200) NOT NULL,
      category VARCHAR(100) NOT NULL,
      description TEXT NOT NULL,
      image TEXT,
      start_at TIMESTAMPTZ NOT NULL,
      end_at TIMESTAMPTZ NOT NULL,
      location VARCHAR(200) NOT NULL,
      city VARCHAR(200) NOT NULL,
      organization VARCHAR(200) NOT NULL,
      organizer_email VARCHAR(254) NOT NULL,
      ticket_type VARCHAR(20) NOT NULL DEFAULT 'free',
      price VARCHAR(100),
      ticket_url TEXT,
      previous_start_at TIMESTAMPTZ,
      previous_end_at TIMESTAMPTZ,
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      review_note TEXT,
      submitted_at DATE NOT NULL DEFAULT CURRENT_DATE
    )
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS anniversaries (
      id BIGSERIAL PRIMARY KEY,
      slug VARCHAR(200) UNIQUE NOT NULL,
      title VARCHAR(200) NOT NULL,
      description TEXT NOT NULL,
      day SMALLINT NOT NULL CHECK (day BETWEEN 1 AND 31),
      month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
      organization VARCHAR(200) NOT NULL,
      image TEXT,
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      review_note TEXT,
      organizer_email VARCHAR(254) NOT NULL,
      submitted_at DATE NOT NULL DEFAULT CURRENT_DATE
    )
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_messages (
      id BIGSERIAL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      email VARCHAR(254) NOT NULL,
      subject VARCHAR(200) NOT NULL,
      message TEXT NOT NULL,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_alert_subscriptions (
      id BIGSERIAL PRIMARY KEY,
      event_slug VARCHAR(200) NOT NULL,
      email VARCHAR(254) NOT NULL,
      subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (event_slug, email)
    )
  `)
}
