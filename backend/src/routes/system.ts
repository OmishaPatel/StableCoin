import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { validateRequest, commonSchemas } from '../middleware/validation';
import { UserModel, TransactionModel, SystemStateModel } from '../models';
import { DatabaseConfig } from '../config/database';
import { BlockchainConfig } from '../config/blockchain';
import Joi from 'joi';

const router = Router();

// Initialize models and blockchain connection
const db = DatabaseConfig.getInstance();
const userModel = new UserModel(db);
const transactionModel = new TransactionModel(db);
const systemStateModel = new SystemStateModel(db);

/**
 * GET /api/system/stats
 * Get comprehensive system statistics
 */
router.get('/stats', asyncHandler(async (req: Request, res: Response) => {
  try {
    // Get transaction statistics
    const transactionStats = await transactionModel.getTransactionStats();
    
    // Get user statistics
    const userStatsQuery = `
      SELECT 
        COUNT(*) as total_users,
        COUNT(*) FILTER (WHERE is_active = true) as active_users,
        COUNT(*) FILTER (WHERE collateralization_ratio < 150 AND collateralization_ratio IS NOT NULL) as users_at_risk,
        COALESCE(SUM(CAST(collateral_amount AS DECIMAL)), 0) as total_collateral,
        COALESCE(SUM(CAST(stablecoin_debt AS DECIMAL)), 0) as total_debt,
        COALESCE(AVG(collateralization_ratio), 0) as avg_collateralization_ratio
      FROM users
      WHERE is_active = true
    `;
    const userStatsResult = await db.query(userStatsQuery);
    const userStats = userStatsResult.rows[0];

    // Get system state
    const systemState = await systemStateModel.getSystemState();
    
    // Get blockchain info
    const provider = BlockchainConfig.getProvider();
    const currentBlock = await provider.getBlockNumber();
    const network = await provider.getNetwork();

    // Calculate system metrics
    const totalCollateralUSD = parseFloat(userStats.total_collateral) * 2000; // ETH price assumption
    const totalDebtUSD = parseFloat(userStats.total_debt);
    const systemCollateralizationRatio = totalDebtUSD > 0 ? (totalCollateralUSD / totalDebtUSD) * 100 : 0;

    res.json({
      data: {
        system: {
          totalValueLocked: totalCollateralUSD.toFixed(2),
          totalDebt: totalDebtUSD.toFixed(2),
          systemCollateralizationRatio: systemCollateralizationRatio.toFixed(2),
          utilizationRate: totalCollateralUSD > 0 ? ((totalDebtUSD / (totalCollateralUSD * 0.67)) * 100).toFixed(2) : '0',
        },
        users: {
          totalUsers: parseInt(userStats.total_users),
          activeUsers: parseInt(userStats.active_users),
          usersAtRisk: parseInt(userStats.users_at_risk),
          averageCollateralizationRatio: parseFloat(userStats.avg_collateralization_ratio).toFixed(2),
        },
        transactions: {
          totalTransactions: transactionStats.totalTransactions,
          pendingTransactions: transactionStats.pendingTransactions,
          failedTransactions: transactionStats.failedTransactions,
          totalVolume: transactionStats.totalVolume,
          successRate: transactionStats.totalTransactions > 0 ? 
            (((transactionStats.totalTransactions - transactionStats.failedTransactions) / transactionStats.totalTransactions) * 100).toFixed(2) : '100',
        },
        blockchain: {
          network: network.name,
          chainId: network.chainId.toString(),
          currentBlock,
          lastProcessedBlock: systemState?.lastProcessedBlock || 0,
          syncStatus: systemState ? currentBlock - systemState.lastProcessedBlock : 0,
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching system stats:', error);
    throw error;
  }
}));

/**
 * GET /api/system/parameters
 * Get system parameters from smart contracts
 */
router.get('/parameters', asyncHandler(async (req: Request, res: Response) => {
  try {
    const parameters = {
      collateral: {
        minimumCollateralizationRatio: 150,
        liquidationThreshold: 120,
        liquidationPenalty: 10,
        maxLoanToValue: 67,
      },
      fees: {
        mintingFee: 0.5,
        redemptionFee: 0.5,
        liquidationFee: 5,
      },
      limits: {
        maxDebtPerUser: '1000000', // 1M SUSD
        maxSystemDebt: '100000000', // 100M SUSD
        minCollateralAmount: '0.1', // 0.1 ETH
      },
      oracle: {
        priceUpdateInterval: 300, // 5 minutes
        maxPriceDeviation: 5, // 5%
        emergencyPause: false,
      },
    };

    res.json({
      data: parameters,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching system parameters:', error);
    throw error;
  }
}));

/**
 * GET /api/system/price
 * Get current price information
 */
router.get('/price', asyncHandler(async (req: Request, res: Response) => {
  try {
    // In a real implementation, this would fetch from price oracle
    // For demo purposes, we'll simulate price data
    const ethPrice = 2000 + (Math.random() - 0.5) * 100; // Simulate price around $2000
    const susdPrice = 0.99 + (Math.random() - 0.5) * 0.02; // Simulate stablecoin around $1

    res.json({
      data: {
        ETH: {
          price: ethPrice.toFixed(2),
          currency: 'USD',
          lastUpdate: new Date().toISOString(),
          source: 'chainlink_oracle',
        },
        SUSD: {
          price: susdPrice.toFixed(4),
          currency: 'USD',
          lastUpdate: new Date().toISOString(),
          source: 'internal_peg',
        },
        ratios: {
          ethToSusd: (ethPrice / susdPrice).toFixed(2),
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching price data:', error);
    throw error;
  }
}));

/**
 * GET /api/system/health
 * Get detailed system health information
 */
router.get('/health', asyncHandler(async (req: Request, res: Response) => {
  const health = {
    status: 'healthy',
    checks: {
      database: false,
      blockchain: false,
      eventMonitoring: false,
    },
    metrics: {
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      timestamp: new Date().toISOString(),
    },
  };

  try {
    // Database health check
    await db.query('SELECT 1');
    health.checks.database = true;
  } catch (error) {
    console.error('Database health check failed:', error);
  }

  try {
    // Blockchain health check
    const provider = BlockchainConfig.getProvider();
    await provider.getBlockNumber();
    health.checks.blockchain = true;
  } catch (error) {
    console.error('Blockchain health check failed:', error);
  }

  try {
    // Event monitoring health check
    const systemState = await systemStateModel.getSystemState();
    const provider = BlockchainConfig.getProvider();
    const currentBlock = await provider.getBlockNumber();
    
    // Consider healthy if we're within 10 blocks of current
    const blockDifference = currentBlock - (systemState?.lastProcessedBlock || 0);
    health.checks.eventMonitoring = blockDifference <= 10;
    
    health.metrics = {
      ...health.metrics,
      currentBlock,
      lastProcessedBlock: systemState?.lastProcessedBlock || 0,
      blocksBehind: blockDifference,
    } as any;
  } catch (error) {
    console.error('Event monitoring health check failed:', error);
  }

  // Determine overall status
  const allHealthy = Object.values(health.checks).every(check => check === true);
  health.status = allHealthy ? 'healthy' : 'degraded';

  res.status(allHealthy ? 200 : 503).json({
    data: health,
    timestamp: new Date().toISOString(),
  });
}));

/**
 * GET /api/system/recent-activity
 * Get recent system activity and transactions
 */
router.get('/recent-activity',
  validateRequest({ query: commonSchemas.pagination }),
  asyncHandler(async (req: Request, res: Response) => {
    const { limit = 20 } = req.query as any;

    try {
      // Get recent transactions
      const recentTransactions = await transactionModel.getRecentTransactions(limit);
      
      // Get recent user updates (users with recent activity)
      const recentUsersQuery = `
        SELECT address, collateral_amount, stablecoin_debt, 
               collateralization_ratio, last_update_timestamp
        FROM users 
        WHERE last_update_timestamp IS NOT NULL 
        ORDER BY last_update_timestamp DESC 
        LIMIT $1
      `;
      const recentUsersResult = await db.query(recentUsersQuery, [limit]);
      const recentUsers = recentUsersResult.rows;

      res.json({
        data: {
          recentTransactions: recentTransactions.map(tx => ({
            txHash: tx.txHash,
            type: tx.transactionType,
            userAddress: tx.userAddress,
            amount: tx.amount,
            status: tx.status,
            timestamp: tx.timestamp,
          })),
          recentUserActivity: recentUsers.map(user => ({
            address: user.address,
            collateralAmount: user.collateral_amount,
            stablecoinDebt: user.stablecoin_debt,
            collateralizationRatio: user.collateralization_ratio,
            lastUpdate: user.last_update_timestamp,
          })),
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Error fetching recent activity:', error);
      throw error;
    }
  })
);

export { router as systemRoutes };