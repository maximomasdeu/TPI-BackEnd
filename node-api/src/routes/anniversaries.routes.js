import { Router } from 'express'
import {
  createAnniversary,
  deleteAnniversary,
  listAnniversaries,
  updateAnniversaryDetails,
  updateAnniversaryStatus,
} from '../controllers/anniversary.controller.js'
import { optionalLogin, requireLogin } from '../middlewares/auth.middleware.js'

const router = Router()

router.get('/', optionalLogin, listAnniversaries)
router.post('/', requireLogin, createAnniversary)
router.patch('/:id', requireLogin, updateAnniversaryDetails)
router.patch('/:id/status', requireLogin, updateAnniversaryStatus)
router.delete('/:id', requireLogin, deleteAnniversary)

export default router
