import { pool } from '../config/db.js'
import { resolveImage } from '../services/storage.service.js'

const publicStatuses = ['published']
const allowedStatuses = ['pending', 'changes_requested', 'published', 'rejected', 'suspended', 'rescheduled', 'cancelled', 'past']

function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 170)
}

export async function listAnniversaries(request, response, next) {
  try {
    const isAdmin = request.user?.role === 'admin'
    const email = request.user?.email
    const query = isAdmin
      ? 'SELECT * FROM anniversaries ORDER BY month, day, title'
      : email
        ? `SELECT * FROM anniversaries WHERE status = ANY($1::text[]) OR organizer_email = $2 ORDER BY month, day, title`
        : 'SELECT * FROM anniversaries WHERE status = ANY($1::text[]) ORDER BY month, day, title'
    const values = isAdmin ? [] : email ? [publicStatuses, email] : [publicStatuses]
    const result = await pool.query(query, values)
    response.json(result.rows.map((item) => {
      if (isAdmin || (email && item.organizer_email === email)) return item
      return { ...item, organizer_email: null, review_note: null }
    }))
  } catch (error) {
    next(error)
  }
}

export async function createAnniversary(request, response, next) {
  try {
    const body = request.body
    const title = String(body.title || '').trim()
    const description = String(body.description || '').trim()
    const organization = String(body.organization || '').trim()
    const day = Number(body.day)
    const month = Number(body.month)
    if (!title || !description || !organization || !Number.isInteger(day) || !Number.isInteger(month)
      || day < 1 || day > 31 || month < 1 || month > 12) {
      response.status(400).json({ message: 'Completá el título, la descripción, la organización y una fecha válida' })
      return
    }

    const slug = slugify(`${title}-${month}-${day}`)
    if (!slug) {
      response.status(400).json({ message: 'El título no permite crear una identificación válida' })
      return
    }
    const image = body.image_source
      ? await resolveImage(body.image_source, 'anniversaries', slug)
      : body.image || null
    const result = await pool.query(
      `INSERT INTO anniversaries (slug, title, description, day, month, organization, image, organizer_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [slug, title, description, day, month, organization, image, request.user.email]
    )
    response.status(201).json(result.rows[0])
  } catch (error) {
    if (error.code === '23505') {
      response.status(409).json({ message: 'Ya existe una efeméride con ese título y fecha' })
      return
    }
    next(error)
  }
}

// Permite al organizador corregir su efeméride y devolverla a revisión.
export async function updateAnniversaryDetails(request, response, next) {
  try {
    if (request.user.role !== 'organizer') {
      response.status(403).json({ message: 'Solo un organizador puede modificar su efeméride' })
      return
    }

    const body = request.body
    const title = String(body.title || '').trim()
    const description = String(body.description || '').trim()
    const organization = String(body.organization || '').trim()
    const day = Number(body.day)
    const month = Number(body.month)
    if (!title || !description || !organization || !Number.isInteger(day) || !Number.isInteger(month)
      || day < 1 || day > 31 || month < 1 || month > 12) {
      response.status(400).json({ message: 'Completá el título, la descripción, la organización y una fecha válida' })
      return
    }

    const current = await pool.query(
      'SELECT status FROM anniversaries WHERE id = $1 AND organizer_email = $2',
      [request.params.id, request.user.email]
    )
    if (!current.rows.length) {
      response.status(404).json({ message: 'Efeméride no encontrada o sin permiso' })
      return
    }
    const currentStatus = current.rows[0].status
    if (!['pending', 'changes_requested'].includes(currentStatus)) {
      response.status(400).json({ message: 'El estado actual de la efeméride no permite modificarla' })
      return
    }

    const slug = slugify(`${title}-${month}-${day}`)
    if (!slug) {
      response.status(400).json({ message: 'El título no permite crear una identificación válida' })
      return
    }
    const image = body.image_source
      ? await resolveImage(body.image_source, 'anniversaries', slug)
      : null
    const result = await pool.query(
      `UPDATE anniversaries SET
        slug = $1, title = $2, description = $3, day = $4, month = $5,
        organization = $6, image = COALESCE($7, image), status = 'pending',
        review_note = '', submitted_at = CURRENT_DATE
       WHERE id = $8 AND organizer_email = $9 AND status = $10
       RETURNING *`,
      [slug, title, description, day, month, organization, image,
        request.params.id, request.user.email, currentStatus]
    )
    if (!result.rows.length) {
      response.status(409).json({ message: 'El estado de la efeméride cambió. Volvé al panel y recargá antes de editarla.' })
      return
    }
    response.json(result.rows[0])
  } catch (error) {
    if (error.code === '23505') {
      response.status(409).json({ message: 'Ya existe una efeméride con ese título y fecha' })
      return
    }
    next(error)
  }
}

export async function updateAnniversaryStatus(request, response, next) {
  try {
    if (request.user.role !== 'admin') {
      response.status(403).json({ message: 'Solo un administrador puede revisar efemérides' })
      return
    }
    const { status, review_note: reviewNote = '' } = request.body
    if (!allowedStatuses.includes(status)) {
      response.status(400).json({ message: 'Estado inválido' })
      return
    }
    const result = await pool.query(
      'UPDATE anniversaries SET status = $1, review_note = $2 WHERE id = $3 RETURNING *',
      [status, reviewNote, request.params.id]
    )
    if (!result.rows.length) {
      response.status(404).json({ message: 'Efeméride no encontrada' })
      return
    }
    response.json(result.rows[0])
  } catch (error) {
    next(error)
  }
}

export async function deleteAnniversary(request, response, next) {
  try {
    const isAdmin = request.user.role === 'admin'
    const result = await pool.query(
      'DELETE FROM anniversaries WHERE id = $1 AND ($2 OR organizer_email = $3) RETURNING id',
      [request.params.id, isAdmin, request.user.email]
    )
    if (!result.rows.length) {
      response.status(404).json({ message: 'Efeméride no encontrada o sin permiso' })
      return
    }
    response.status(204).send()
  } catch (error) {
    next(error)
  }
}
