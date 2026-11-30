import { randomUUID } from 'node:crypto'

const imageExtensions = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
}

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

export async function resolveImage(imageSource, folder, key) {
  if (!imageSource) return null

  if (imageSource.type === 'url') {
    try {
      const url = new URL(imageSource.url)
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error()
      return url.toString()
    } catch {
      throw httpError(400, 'La URL de la imagen no es válida')
    }
  }

  if (imageSource.type !== 'file') {
    throw httpError(400, 'El formato de imagen no es válido')
  }

  const contentType = imageExtensions[imageSource.content_type]
  if (!contentType || typeof imageSource.base64 !== 'string') {
    throw httpError(400, 'El tipo de imagen no está permitido')
  }

  const base64 = imageSource.base64.replace(/^data:[^;]+;base64,/, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw httpError(400, 'El archivo de imagen está dañado')
  }

  const bytes = Buffer.from(base64, 'base64')
  if (!bytes.length || bytes.length > 2.5 * 1024 * 1024) {
    throw httpError(413, 'La imagen debe pesar menos de 2,5 MB')
  }

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const secretKey = process.env.SUPABASE_SECRET_KEY
  const bucket = process.env.SUPABASE_EVENT_IMAGES_BUCKET
  if (!supabaseUrl || !secretKey || !bucket) {
    throw httpError(503, 'El almacenamiento de imágenes no está configurado')
  }

  const objectPath = `${folder}/${key}/${randomUUID()}.${contentType}`
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/')
  const headers = {
    apikey: secretKey,
    'Content-Type': imageSource.content_type,
    'x-upsert': 'false',
  }
  if (!secretKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${secretKey}`
  }

  const upload = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: 'POST',
    headers,
    body: bytes,
  })
  if (!upload.ok) {
    const responseText = await upload.text().catch(() => '')
    let details = upload.statusText
    try {
      const responseBody = JSON.parse(responseText)
      details = [responseBody.statusCode, responseBody.error, responseBody.message]
        .filter(Boolean)
        .join(': ')
        .slice(0, 400) || details
    } catch {
      // Keep a short response excerpt when Storage does not return JSON.
    }
    console.error('[storage] Supabase image upload rejected', {
      status: upload.status,
      statusText: upload.statusText,
      details,
    })
    throw httpError(502, 'No se pudo guardar la imagen. Intentá con otra imagen o una URL.')
  }

  const publicPath = objectPath.split('/').map(encodeURIComponent).join('/')
  return `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${publicPath}`
}
