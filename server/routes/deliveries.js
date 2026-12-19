import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { replayDelivery } from '../controllers/replayController.js';

const router = Router();

router.use(authMiddleware);

router.post('/:id/replay', replayDelivery);

export default router;
