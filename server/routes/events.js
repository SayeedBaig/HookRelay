import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { listEvents, getEvent } from '../controllers/eventController.js';
import { replayEvent } from '../controllers/replayController.js';

const router = Router();

router.use(authMiddleware);

router.get('/', listEvents);
router.get('/:id', getEvent);
router.post('/:id/replay', replayEvent);

export default router;
