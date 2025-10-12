import { Router, Request, Response } from 'express';
import Joi from 'joi';
import { asyncHandler } from '../middleware/errorHandler';
import { validateRequest } from '../middleware/validation';
import { UserModel, TransactionModel } from '../models';
import { DatabaseConfig } from '../config/database';
import { ethers } from 'ethers';
import { BlockchainConfig } from '../config/blockchain';

const blockchainService = BlockchainConfig.getBlockchainService();
const router = Router();

// Validation schemas for input validation
const addressSchema = Joi.object({
  address: Joi.string()
    .pattern(/^0x[a-fA-F0-9]{40}$/)
    .required()
    .messages({
      'string.pattern.base': 'Invalid Ethereum address format',
    }),
});

const paginationSchema = Joi.object({
  limit: Joi.number().integer().min(1).max(100).default(20),
  offset: Joi.number().integer().min(0).default(0),
});

// Initialize models
const db = DatabaseConfig.getInstance();
const userModel = new UserModel(db);
const transactionModel = new TransactionModel(db);

/**
 * GET /api/users/:address
 * Get user position data including collateral, debt, and ratios
 */
router.get('/:address', 
  validateRequest({ params: addressSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { address } = req.params;
    
    const user = await userModel.getUserByAddress(address);
    
    if (!user) {
      res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'User not found or has no positions',
          address: address.toLowerCase(),
        },
      });
      return;
    }

    try {
      // Get real ETH price from oracle
      const priceData = await blockchainService.getCurrentPrice();
      const ethPriceUSD = parseFloat(priceData.price);

      // Calculate metrics with real price
      const collateralAmount = parseFloat(user.collateral_amount || '0');
      const stablecoinDebt = parseFloat(user.stablecoin_debt || '0');
      const collateralizationRatio = user.collateralization_ratio;
      
      const collateralUSD = collateralAmount * ethPriceUSD;
      const healthFactor = collateralizationRatio ? collateralizationRatio / 150 : null;
      
      res.json({
        data: {
          address: user.address,
          position: {
            collateralAmount: user.collateral_amount,
            collateralValueUSD: collateralUSD.toFixed(2),
            stablecoinDebt: user.stablecoin_debt,
            collateralizationRatio: collateralizationRatio,
            healthFactor: healthFactor ? healthFactor.toFixed(3) : null,
            isActive: user.is_active,
            lastUpdate: user.last_update_timestamp,
          },
          riskLevel: getRiskLevel(collateralizationRatio),
          priceInfo: {
            ethPrice: priceData.price,
            priceSource: priceData.source,
            lastPriceUpdate: new Date(priceData.timestamp * 1000).toISOString(),
          },
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Error fetching price data, using fallback:', error);
      // Fallback to hardcoded price if oracle fails
      const fallbackPrice = 2000;
      const collateralAmount = parseFloat(user.collateral_amount || '0');
      const collateralizationRatio = user.collateralization_ratio;
      const collateralUSD = collateralAmount * fallbackPrice;
      const healthFactor = collateralizationRatio ? collateralizationRatio / 150 : null;
      
      res.json({
        data: {
          address: user.address,
          position: {
            collateralAmount: user.collateral_amount,
            collateralValueUSD: collateralUSD.toFixed(2),
            stablecoinDebt: user.stablecoin_debt,
            collateralizationRatio: collateralizationRatio,
            healthFactor: healthFactor ? healthFactor.toFixed(3) : null,
            isActive: user.is_active,
            lastUpdate: user.last_update_timestamp,
          },
          riskLevel: getRiskLevel(collateralizationRatio),
          priceInfo: {
            ethPrice: fallbackPrice.toString(),
            priceSource: 'fallback',
            lastPriceUpdate: new Date().toISOString(),
          },
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
        timestamp: new Date().toISOString(),
      });
    }
  })
);


/**
 * GET /api/users/:address/transactions
 * Get user transaction history with pagination
 */
router.get('/:address/transactions',
  validateRequest({ 
    params: addressSchema,
    query: paginationSchema 
  }),
  asyncHandler(async (req: Request, res: Response) => {
    const { address } = req.params;
    const { limit = 20, offset = 0 } = req.query as any;

    // Verify user exists
    const user = await userModel.getUserByAddress(address);
    if (!user) {
      res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'User not found',
          address: address.toLowerCase(),
        },
      });
      return;
    }

    // Get user transactions
    const transactions = await transactionModel.getTransactionsByUser(address, limit, offset);
    
    res.json({
      data: {
        transactions: transactions.map(tx => ({
          id: tx.id,
          txHash: tx.txHash,
          type: tx.transactionType,
          amount: tx.amount,
          status: tx.status,
          blockNumber: tx.blockNumber,
          timestamp: tx.timestamp,
          gasUsed: tx.gasUsed,
          gasPrice: tx.gasPrice,
        })),
        pagination: {
          limit,
          offset,
          hasMore: transactions.length === limit,
        },
      },
      timestamp: new Date().toISOString(),
    });
  })
);

/**
 * GET /api/users/:address/balance
 * Get detailed balance information for a user
 */
router.get('/:address/balance',
  validateRequest({ params: addressSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { address } = req.params;
    
    const user = await userModel.getUserByAddress(address);
    
    if (!user) {
      res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'User not found',
          address: address.toLowerCase(),
        },
      });
      return;
    }

    try {
      // Get real ETH price
      const priceData = await blockchainService.getCurrentPrice();
      const ethPriceUSD = parseFloat(priceData.price);

      const collateralAmount = parseFloat(user.collateral_amount || '0');
      const stablecoinDebt = parseFloat(user.stablecoin_debt || '0');
      const collateralizationRatio = user.collateralization_ratio;
      
      const collateralValue = collateralAmount * ethPriceUSD;
      const maxBorrowable = collateralValue * 0.67;
      const currentDebt = stablecoinDebt;
      const availableToBorrow = Math.max(0, maxBorrowable - currentDebt);

      res.json({
        data: {
          address: user.address,
          balances: {
            collateral: {
              amount: user.collateral_amount,
              valueUSD: collateralValue.toFixed(2),
              symbol: 'ETH',
            },
            debt: {
              amount: user.stablecoin_debt,
              symbol: 'SUSD',
            },
          },
          borrowingCapacity: {
            maxBorrowable: maxBorrowable.toFixed(2),
            currentDebt: currentDebt.toFixed(2),
            availableToBorrow: availableToBorrow.toFixed(2),
            utilizationRate: maxBorrowable > 0 ? ((currentDebt / maxBorrowable) * 100).toFixed(2) : '0',
          },
          ratios: {
            collateralizationRatio: collateralizationRatio,
            loanToValue: maxBorrowable > 0 ? ((currentDebt / collateralValue) * 100).toFixed(2) : '0',
          },
          priceInfo: {
            ethPrice: priceData.price,
            priceSource: priceData.source,
            lastPriceUpdate: new Date(priceData.timestamp * 1000).toISOString(),
          },
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Error fetching price data for balance:', error);
      // Fallback implementation
      const fallbackPrice = 2000;
      // ... rest of fallback logic similar to above
    }
  })
);

/**
 * GET /api/users
 * Get list of users with optional filtering
 */
router.get('/',
  validateRequest({ query: paginationSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { limit = 20, offset = 0 } = req.query as any;
    const { riskLevel, minCollateral } = req.query as any;

    let users;
    
    if (riskLevel === 'high') {
      // Get users at risk of liquidation
      users = await userModel.getUsersAtRisk(150); // Below 150% ratio
    } else {
      // Get all active users (this would need a new method in UserModel)
      const query = `
        SELECT * FROM users 
        WHERE is_active = true 
        ${minCollateral ? 'AND CAST(collateral_amount AS DECIMAL) >= $3' : ''}
        ORDER BY CAST(collateral_amount AS DECIMAL) DESC 
        LIMIT $1 OFFSET $2
      `;
      const values = [limit, offset];
      if (minCollateral) values.push(minCollateral);
      
      const result = await db.query(query, values);
      users = result.rows;
    }

    res.json({
      data: {
        users: users.map(user => ({
          address: user.address,
          collateralAmount: user.collateral_amount,
          stablecoinDebt: user.stablecoin_debt,
          collateralizationRatio: user.collateralization_ratio,
          riskLevel: getRiskLevel(user.collateralization_ratio),
          lastUpdate: user.last_update_timestamp,
          isActive: user.is_active,
        })),
        pagination: {
          limit,
          offset,
          hasMore: users.length === limit,
        },
        filters: {
          riskLevel,
          minCollateral,
        },
      },
      timestamp: new Date().toISOString(),
    });
  })
);

// Helper function to determine risk level
function getRiskLevel(ratio: number | null): string {
  if (!ratio) return 'unknown';
  if (ratio < 120) return 'critical';
  if (ratio < 150) return 'high';
  if (ratio < 200) return 'medium';
  return 'low';
}

export { router as userRoutes };