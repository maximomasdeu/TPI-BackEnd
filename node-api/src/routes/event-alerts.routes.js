import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { pool } from '../config/db.js'
import { eventAlertMailConfigured } from '../services/event-alert-mailer.js'

const router = Router()
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// Expone el estado del enlace de calendario con los datos que se pueden mostrar al público.
router.get('/events/:slug', async (request, response) => {
  response.set('Cache-Control', 'no-store')
  const { rows: [event] } = await pool.query(`
    SELECT status,
      CASE WHEN status IN ('published', 'rescheduled', 'suspended', 'past') THEN title END AS title,
      CASE WHEN status IN ('published', 'rescheduled', 'past') THEN start_at END AS start_at,
      CASE WHEN status IN ('published', 'rescheduled', 'past') THEN location END AS location,
      CASE WHEN status IN ('published', 'rescheduled', 'past') THEN city END AS city
    FROM events
    WHERE slug = $1 AND status IN ('published', 'rescheduled', 'suspended', 'past', 'cancelled', 'deleted')
  `, [request.params.slug])
  if (!event) return response.status(404).json({ message: 'Este evento no está disponible en la agenda.' })
  response.json(event)
})

// Registra la solicitud y encola el correo de confirmación en una sola operación.
router.post('/events/:slug', async (request, response) => {
  const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return response.status(400).json({ message: 'Ingresá un correo válido.' })
  }
  if (!eventAlertMailConfigured()) {
    return response.status(503).json({ message: 'Los avisos por correo no están disponibles por el momento.' })
  }

  const { rows: [result] } = await pool.query(`
    WITH event AS (
      SELECT slug, title FROM events
      WHERE slug = $1 AND status IN ('published', 'rescheduled') AND end_at >= now()
    ), subscription AS (
      INSERT INTO event_alert_subscriptions (event_slug, email, token)
      SELECT slug, $2, $3 FROM event
      ON CONFLICT (event_slug, email) DO UPDATE SET requested_at = now()
      WHERE event_alert_subscriptions.confirmed_at IS NULL
        AND event_alert_subscriptions.requested_at < now() - interval '10 minutes'
      RETURNING token
    ), confirmation AS (
      INSERT INTO event_alert_emails (token, kind, title)
      SELECT subscription.token, 'confirm', event.title FROM subscription CROSS JOIN event
      ON CONFLICT DO NOTHING
    )
    SELECT EXISTS (SELECT FROM event) AS available
  `, [request.params.slug, email, randomUUID()])
  if (!result.available) {
    return response.status(404).json({ message: 'Este evento ya no admite nuevos avisos.' })
  }
  response.status(202).json({ message: 'Si falta confirmar tus avisos, vas a recibir un correo.' })
})

function managementPage(response, title, content) {
  response.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  })
  response.type('html').send(`<!doctype html>
    <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${title} | Agenda Ciudad</title>
        <style>
          * { box-sizing: border-box; }
          body {
            min-height: 100vh;
            margin: 0;
            padding: 24px;
            display: grid;
            place-items: center;
            background: #f2ead8;
            color: #5f3711;
            font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          }
          main {
            width: min(100%, 440px);
            padding: 36px;
            border: 1px solid #d9c5a8;
            border-radius: 20px;
            background: #f7f6e4;
            box-shadow: 0 16px 48px rgb(95 55 17 / 10%);
          }
          .brand {
            margin-bottom: 28px;
            font-size: 0.8rem;
            font-weight: 750;
            letter-spacing: 0.12em;
          }
          .icon {
            display: grid;
            width: 48px;
            height: 48px;
            margin-bottom: 20px;
            place-items: center;
            border-radius: 14px;
            background: #e2d5c1;
            font-size: 1.4rem;
          }
          h1 {
            margin: 0 0 12px;
            font-size: clamp(1.7rem, 6vw, 2rem);
            line-height: 1.15;
          }
          p {
            margin: 0 0 24px;
            color: rgb(95 55 17 / 78%);
            line-height: 1.6;
          }
          form { margin-top: 28px; }
          button {
            width: 100%;
            min-height: 48px;
            padding: 12px 20px;
            border: 0;
            border-radius: 10px;
            background: #5f3711;
            color: #fff;
            font: inherit;
            font-weight: 700;
            cursor: pointer;
          }
          button:hover { filter: brightness(1.15); }
          button:focus-visible { outline: 3px solid #d4c098; outline-offset: 3px; }
          @media (max-width: 480px) {
            body { padding: 16px; }
            main { padding: 28px 24px; }
          }
        </style>
      </head>
      <body>
        <main>
          <div class="brand">AGENDA CIUDAD</div>
          <div class="icon" aria-hidden="true">✉</div>
          <h1>${title}</h1>
          ${content}
        </main>
      </body>
    </html>`)
}

// GET muestra el formulario de confirmación o baja. Solo el POST cambia la suscripción.
router.route('/:token/:action')
  .all((request, response, next) => {
    if (!uuidPattern.test(request.params.token) || !['confirmar', 'baja'].includes(request.params.action)) {
      return response.sendStatus(404)
    }
    next()
  })
  .get((request, response) => {
    const label = request.params.action === 'confirmar' ? 'Confirmar avisos' : 'Dejar de recibir avisos'
    const description = request.params.action === 'confirmar'
      ? 'Confirmá que querés recibir por correo las novedades sobre este evento.'
      : 'Si continuás, vas a dejar de recibir avisos por correo sobre este evento.'
    managementPage(response, label, `<p>${description}</p><form method="post"><button type="submit">${label}</button></form>`)
  })
  .post(async (request, response) => {
    const { token, action } = request.params
    if (action === 'baja') {
      await pool.query('DELETE FROM event_alert_subscriptions WHERE token = $1', [token])
      return managementPage(response, 'Baja confirmada', '<p>Ya no vas a recibir avisos sobre este evento.</p>')
    }
    const result = await pool.query(`
      UPDATE event_alert_subscriptions
      SET confirmed_at = COALESCE(confirmed_at, now())
      WHERE token = $1 AND (confirmed_at IS NOT NULL OR requested_at >= now() - interval '2 days')
    `, [token])
    if (!result.rowCount) {
      return managementPage(response.status(404), 'Enlace vencido o inválido', '<p>Podés volver a pedir avisos desde la agenda.</p>')
    }
    managementPage(response, 'Avisos confirmados', '<p>Vas a recibir un correo si cambia el evento.</p>')
  })

export default router
