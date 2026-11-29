import { pool } from '../config/db.js'

export async function listContactMessages(request, response, next) {
  try {
    if (request.user.role !== 'admin') {
      response.status(403).json({ message: 'Solo un administrador puede ver los mensajes' })
      return
    }
    const result = await pool.query('SELECT * FROM contact_messages ORDER BY submitted_at DESC')
    response.json(result.rows)
  } catch (error) {
    next(error)
  }
}

export async function createContactMessage(request, response, next) {
  try {
    const name = String(request.body.name || '').trim()
    const email = String(request.body.email || '').trim()
    const subject = String(request.body.subject || '').trim()
    const message = String(request.body.message || '').trim()
    if (!name || !email || !subject || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      response.status(400).json({ message: 'Completá todos los campos con un correo válido' })
      return
    }
    const result = await pool.query(
      'INSERT INTO contact_messages (name, email, subject, message) VALUES ($1,$2,$3,$4) RETURNING id, submitted_at',
      [name, email, subject, message]
    )
    response.status(201).json({ ok: true, ...result.rows[0] })
  } catch (error) {
    next(error)
  }
}
