import { randomUUID } from 'node:crypto'
import { pool } from '../config/db.js'
import { deleteStoredImage, processAndStoreEventImage } from '../services/event-image.service.js'
import { proposalVisibility } from './proposal-visibility.js'

const publicStatuses = ['published']

function createAnniversarySlug(title) {
  const titleSlug = String(title).toLocaleLowerCase('es-AR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 150)
    .replace(/-+$/g, '')
  return `${titleSlug || 'efemeride'}-${randomUUID()}`
}

// Lista efemérides por fecha y aplica filtros de estado y permisos de administración.
export async function listAnniversaries(request, response, next) {
  try {
    const includeDeleted = request.query.include_deleted === 'true'
    const requestedStatus = request.query.status
    if (includeDeleted && request.user?.role !== 'admin') {
      response.status(403).json({ message: 'Solo administración puede consultar efemérides eliminadas' })
      return
    }

    const values = []
    const visibility = proposalVisibility(request.user, publicStatuses, values, includeDeleted)
    const statusFilter = typeof requestedStatus === 'string' && requestedStatus ? ` AND status = $${values.push(requestedStatus)}` : ''
    const result = await pool.query(
      `SELECT * FROM anniversaries WHERE ${visibility}${statusFilter} ORDER BY month, day, submitted_at`,
      values
    )
    response.json(result.rows)
  } catch (error) {
    next(error)
  }
}

// Busca por ID aplicando la visibilidad pública, del organizador y de administración.
export async function getAnniversary(request, response, next) {
  try {
    const values = [request.params.id]
    const visibility = proposalVisibility(request.user, publicStatuses, values, true)
    const result = await pool.query(
      `SELECT * FROM anniversaries WHERE id = $1 AND ${visibility}`,
      values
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

// Valida y crea una propuesta de efeméride, incluyendo su imagen opcional.
export async function createAnniversary(request, response, next) {
  let storedImage = null
  try {
    const body = request.body
    const requiredFields = ['title', 'description', 'day', 'month', 'organization']
    const missingField = requiredFields.find((field) => !String(body[field] || '').trim())
    if (missingField) {
      response.status(400).json({ message: `Falta el campo obligatorio: ${missingField}` })
      return
    }

    const day = Number(body.day)
    const month = Number(body.month)
    if (!Number.isInteger(day) || day < 1 || day > 31 || !Number.isInteger(month) || month < 1 || month > 12) {
      response.status(400).json({ message: 'El día o el mes no son válidos' })
      return
    }

    const slug = createAnniversarySlug(body.title)
    if (body.image_source && body.image) {
      const error = new Error('Elegí una sola fuente para la imagen de la efeméride.')
      error.statusCode = 400
      throw error
    }
    if (body.image_source) {
      const imageSlug = `efemeride-${month}-${day}-${body.title}`
      storedImage = await processAndStoreEventImage(body.image_source, imageSlug)
    }

    const result = await pool.query(
      `INSERT INTO anniversaries (
        slug, title, description, day, month, organization, image,
        organizer_email, status, submitted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',CURRENT_DATE)
      RETURNING *`,
      [
        slug, body.title, body.description, day, month, body.organization,
        storedImage?.url || body.image || null, request.user.email,
      ]
    )
    response.status(201).json(result.rows[0])
  } catch (error) {
    if (storedImage?.path) await deleteStoredImage(storedImage.path).catch(() => {})
    next(error)
  }
}

// Cambia el estado de una efeméride; la operación está reservada a administración.
export async function updateAnniversaryStatus(request, response, next) {
  try {
    const allowedStatuses = ['pending', 'changes_requested', 'published', 'rejected']
    const status = request.body.status
    if (!allowedStatuses.includes(status) || request.user.role !== 'admin') {
      response.status(400).json({ message: 'Estado inválido' })
      return
    }

    const result = await pool.query(
      `UPDATE anniversaries
      SET status = $1, review_note = $2
      WHERE id = $3
       RETURNING *`,
      [status, request.body.review_note || '', request.params.id]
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

// El organizador elimina su propuesta; admin da de baja una publicada con motivo.
export async function deleteAnniversary(request, response, next) {
  try {
    if (request.user.role === 'admin') {
      const reason = String(request.body?.reason || '').trim()
      if (!reason) {
        response.status(400).json({ message: 'El motivo de eliminación es obligatorio' })
        return
      }

      const result = await pool.query(
        `UPDATE anniversaries
         SET status = 'deleted', review_note = $1
         WHERE id = $2 AND status = 'published'
         RETURNING *`,
        [reason, request.params.id]
      )
      if (!result.rows.length) {
        response.status(404).json({ message: 'Efeméride no encontrada o no está publicada' })
        return
      }
      response.json(result.rows[0])
      return
    }

    const result = await pool.query(
      'DELETE FROM anniversaries WHERE id = $1 AND organizer_email = $2 RETURNING id',
      [request.params.id, request.user.email]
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
