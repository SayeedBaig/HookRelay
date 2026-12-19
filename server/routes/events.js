import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { replayEvent } from '../controllers/replayController.js';

const router = Router();

router.use(authMiddleware);

router.post('/:id/replay', replayEvent);

export default router;
