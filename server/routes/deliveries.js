import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { listDeliveries } from '../controllers/deliveryController.js';
import { replayDelivery } from '../controllers/replayController.js';

const router = Router();

router.use(authMiddleware);

router.get('/', listDeliveries);
router.post('/:id/replay', replayDelivery);

export default router;
