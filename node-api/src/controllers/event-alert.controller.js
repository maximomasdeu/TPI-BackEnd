import { pool } from '../config/db.js'

const publicStatuses = ['published', 'suspended', 'rescheduled', 'past', 'cancelled']
let alertSubscriptionsTableReady

// Vercel carga app.js como función y no ejecuta server.js, donde se inicializa el esquema local.
function ensureAlertSubscriptionsTable() {
  if (!alertSubscriptionsTableReady) {
    alertSubscriptionsTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS event_alert_subscriptions (
        id BIGSERIAL PRIMARY KEY,
        event_slug VARCHAR(200) NOT NULL,
        email VARCHAR(254) NOT NULL,
        subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (event_slug, email)
      )
    `).then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS event_alert_subscriptions_event_slug_email_key
      ON event_alert_subscriptions (event_slug, email)
    `)).catch((error) => {
      alertSubscriptionsTableReady = null
      throw error
    })
  }
  return alertSubscriptionsTableReady
}

export async function getEventAlertStatus(request, response, next) {
  try {
    const result = await pool.query(
      'SELECT slug, title, status, start_at, end_at, location, city FROM events WHERE slug = $1 AND status = ANY($2::text[])',
      [request.params.slug, publicStatuses]
    )
    if (!result.rows.length) {
      response.status(404).json({ message: 'Evento no encontrado' })
      return
    }
    response.json(result.rows[0])
  } catch (error) {
    next(error)
  }
}

export async function subscribeToEventAlerts(request, response, next) {
  try {
    const email = String(request.body.email || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      response.status(400).json({ message: 'Ingresá un correo electrónico válido' })
      return
    }
    const event = await pool.query(
      "SELECT slug FROM events WHERE slug = $1 AND status IN ('published','rescheduled')",
      [request.params.slug]
    )
    if (!event.rows.length) {
      response.status(404).json({ message: 'El evento no está disponible para avisos' })
      return
    }
    await ensureAlertSubscriptionsTable()
    const result = await pool.query(
      `INSERT INTO event_alert_subscriptions (event_slug, email)
       VALUES ($1, $2) ON CONFLICT (event_slug, email) DO NOTHING RETURNING event_slug`,
      [request.params.slug, email]
    )
    const subscribed = Boolean(result.rows.length)
    response.status(subscribed ? 201 : 200).json({
      ok: true,
      subscribed,
      message: subscribed
        ? 'Tu solicitud de avisos quedó guardada para este evento.'
        : 'Ese correo ya estaba registrado para este evento.',
    })
  } catch (error) {
    next(error)
  }
}
