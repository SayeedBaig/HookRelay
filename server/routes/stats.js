import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { getDashboardStats } from '../controllers/statsController.js';

const router = Router();

router.use(authMiddleware);

router.get('/', getDashboardStats);

export default router;
