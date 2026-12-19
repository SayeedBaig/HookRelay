import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import * as destinationController from '../controllers/destinationController.js';

const router = Router();

router.use(authMiddleware);

router.post('/', destinationController.createDestination);
router.get('/', destinationController.listDestinations);
router.get('/:id', destinationController.getDestination);
router.patch('/:id', destinationController.updateDestination);
router.post('/:id/rotate-secret', destinationController.rotateOutgoingSecret);
router.delete('/:id', destinationController.deleteDestination);

export default router;
