import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import * as sourceController from '../controllers/sourceController.js';

const router = Router();

router.use(authMiddleware);

router.post('/', sourceController.createSource);
router.get('/', sourceController.listSources);
router.get('/:id', sourceController.getSource);
router.patch('/:id', sourceController.updateSource);
router.post('/:id/rotate-secret', sourceController.rotateIncomingSecret);
router.delete('/:id', sourceController.deleteSource);

export default router;
