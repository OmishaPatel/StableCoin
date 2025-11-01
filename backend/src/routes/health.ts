import { Router, Request, Response } from 'express';
import { DatabaseConfig } from '../config/database';
import { BlockchainConfig } from '../config/blockchain';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      version: process.env.npm_package_version || '1.0.0',
    };

    res.json(health);
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

router.get('/detailed', async (req: Request, res: Response) => {
  const checks = {
    database: false,
    blockchain: false,
    redis: false,
    timestamp: new Date().toISOString(),
  };

  try {
    const db = DatabaseConfig.getInstance();
    await db.query('SELECT 1');
    checks.database = true;
  } catch (error) {
    console.error('Database health check failed:', error);
  }

  try {
    // Test blockchain connection
    const provider = BlockchainConfig.getProvider();
    await provider.getBlockNumber();
    checks.blockchain = true;
  } catch (error) {
    console.error('Blockchain health check failed:', error);
  }

  try {
    // Test Redis connection
    const redis = BlockchainConfig.getRedisInstance();
    await redis.ping();
    checks.redis = true;
  } catch (error) {
    console.error('Redis health check failed:', error);
  }

  const allHealthy = Object.values(checks).every(check => 
    typeof check === 'boolean' ? check : true
  );

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'healthy' : 'degraded',
    checks,
  });
});

export { router as healthRoutes };
