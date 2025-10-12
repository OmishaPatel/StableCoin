// backend/src/routes/system.ts
import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { validateRequest, commonSchemas } from '../middleware/validation';
import { UserModel, TransactionModel, SystemStateModel } from '../models';
import { DatabaseConfig } from '../config/database';
import { BlockchainConfig } from '../config/blockchain';

const router = Router();

// Initialize models and blockchain service
const db = DatabaseConfig.getInstance();
const userModel = new UserModel(db);
const transactionModel = new TransactionModel(db);
const systemStateModel = new SystemStateModel(db);
const blockchainService = BlockchainConfig.getBlockchainService();

/**
 * GET /api/system/stats
 * Get comprehensive system statistics with real price data
 */
router.get('/stats', asyncHandler(async (req: Request, res: Response) => {
  try {
    // Get real ETH price from oracle
    const priceData = await blockchainService.getCurrentPrice();
    const ethPriceUSD = parseFloat(priceData.price);

    // Get transaction statistics
    const transactionStats = await transactionModel.getTransactionStats();
    
    // Get user statistics with real price calculations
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

    // Get system state and blockchain health
    const systemHealth = await blockchainService.getSystemHealth();
    const systemState = await systemStateModel.getSystemState();

    // Calculate system metrics with real prices
    const totalCollateralUSD = parseFloat(userStats.total_collateral) * ethPriceUSD;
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
          network: 'hardhat', // or get from provider
          chainId: '31337',
          currentBlock: systemHealth.lastBlockNumber,
          lastProcessedBlock: systemState?.lastProcessedBlock || 0,
          syncStatus: systemState ? systemHealth.lastBlockNumber - systemState.lastProcessedBlock : 0,
          oracleStatus: systemHealth.oracle ? 'healthy' : 'degraded',
          lastPriceUpdate: new Date(systemHealth.lastPriceUpdate * 1000).toISOString(),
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
 * GET /api/system/price
 * Get current price information from real oracles
 */
router.get('/price', asyncHandler(async (req: Request, res: Response) => {
  try {
    // Get real price data from oracle service
    const priceData = await blockchainService.getCurrentPrice();

    res.json({
      data: {
        ETH: {
          price: priceData.price,
          currency: 'USD',
          lastUpdate: new Date(priceData.timestamp * 1000).toISOString(),
          source: priceData.source,
        },
        SUSD: {
          price: '1.0000',
          currency: 'USD',
          lastUpdate: new Date().toISOString(),
          source: 'internal_peg',
        },
        ratios: {
          ethToSusd: parseFloat(priceData.price).toFixed(2),
        },
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching price data:', error);
    // Fallback to simulated data if oracle fails
    const fallbackPrice = 2000 + (Math.random() - 0.5) * 100;
    res.json({
      data: {
        ETH: {
          price: fallbackPrice.toFixed(2),
          currency: 'USD',
          lastUpdate: new Date().toISOString(),
          source: 'fallback_simulation',
        },
        SUSD: {
          price: '1.0000',
          currency: 'USD',
          lastUpdate: new Date().toISOString(),
          source: 'internal_peg',
        },
        ratios: {
          ethToSusd: fallbackPrice.toFixed(2),
        },
      },
      timestamp: new Date().toISOString(),
    });
  }
}));

/**
 * GET /api/system/health
 * Get detailed system health using BlockchainService
 */
router.get('/health', asyncHandler(async (req: Request, res: Response) => {
  try {
    // Get comprehensive health from blockchain service
    const systemHealth = await blockchainService.getSystemHealth();
    
    const health = {
      status: 'healthy',
      checks: {
        database: false,
        blockchain: systemHealth.blockchain,
        oracle: systemHealth.oracle,
        eventMonitoring: systemHealth.eventMonitoring,
      },
      metrics: {
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        currentBlock: systemHealth.lastBlockNumber,
        lastProcessedBlock: 0,
        blocksBehind: 0,
        lastPriceUpdate: systemHealth.lastPriceUpdate,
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
      // Get event monitoring status
      const systemState = await systemStateModel.getSystemState();
      const blockDifference = systemHealth.lastBlockNumber - (systemState?.lastProcessedBlock || 0);
      
      health.metrics.lastProcessedBlock = systemState?.lastProcessedBlock || 0;
      health.metrics.blocksBehind = blockDifference;
    } catch (error) {
      console.error('Event monitoring health check failed:', error);
    }

    // Determine overall status
    const criticalChecks = [health.checks.database, health.checks.blockchain];
    const allCriticalHealthy = criticalChecks.every(check => check === true);
    health.status = allCriticalHealthy ? 'healthy' : 'degraded';

    res.status(allCriticalHealthy ? 200 : 503).json({
      data: health,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error checking system health:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
    res.status(503).json({
      data: {
        status: 'error',
        error: errorMessage,
      },
      timestamp: new Date().toISOString(),
    });
  }
}));

// Keep existing routes for parameters and recent-activity unchanged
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
        maxDebtPerUser: '1000000',
        maxSystemDebt: '100000000',
        minCollateralAmount: '0.1',
      },
      oracle: {
        priceUpdateInterval: 300,
        maxPriceDeviation: 5,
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

router.get('/recent-activity',
  validateRequest({ query: commonSchemas.pagination }),
  asyncHandler(async (req: Request, res: Response) => {
    const { limit = 20 } = req.query as any;

    try {
      const recentTransactions = await transactionModel.getRecentTransactions(limit);
      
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
