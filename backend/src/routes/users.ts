import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();


router.get('/:address', asyncHandler(async (req: Request, res: Response) => {
  const { address } = req.params;
  
  // TODO: Implement user lookup from database
  
  res.json({
    message: 'User endpoint - to be implemented in Task 13',
    address,
    timestamp: new Date().toISOString(),
  });
}));


router.get('/', asyncHandler(async (req: Request, res: Response) => {
  // TODO: Implement user listing from database
  
  res.json({
    message: 'Users listing endpoint - to be implemented in Task 13',
    timestamp: new Date().toISOString(),
  });
}));

export { router as userRoutes };