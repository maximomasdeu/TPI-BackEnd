import { Router } from 'express'
import { getEventAlertStatus, subscribeToEventAlerts } from '../controllers/event-alert.controller.js'

const router = Router()

router.get('/events/:slug', getEventAlertStatus)
router.post('/events/:slug', subscribeToEventAlerts)

export default router
