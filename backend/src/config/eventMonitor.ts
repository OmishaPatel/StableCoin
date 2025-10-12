import { EventMonitorService } from '../services/EventMonitorService';
import { DatabaseService } from '../services/DatabaseService';
import { OracleService } from '../services/OracleService';
import { logger } from '../middleware/logger';
import { Pool } from 'pg';
import { ethers } from 'ethers';
import { BlockchainConfig } from './blockchain';

// Contract ABIs (simplified for key events)
const COLLATERAL_MANAGER_ABI = [
  "event CollateralDeposited(address indexed user, uint256 amount)",
  "event StablecoinMinted(address indexed user, uint256 amount)",
  "event StablecoinRedeemed(address indexed user, uint256 amount)",
  "event CollateralWithdrawn(address indexed user, uint256 amount)"
];

const LIQUIDATION_ENGINE_ABI = [
  "event PositionLiquidated(address indexed user, address indexed liquidator, uint256 collateralAmount, uint256 debtAmount, uint256 penalty)"
];

export function createEventMonitor(
  rpcUrl: string,
  contractAddresses: {
    collateralManager: string;
    liquidationEngine: string;
  },
  dbPool: Pool,
  loggerInstance: typeof logger
): EventMonitorService {
  
  const config = {
    rpcUrl,
    contracts: [
      {
        address: contractAddresses.collateralManager,
        abi: COLLATERAL_MANAGER_ABI,
        startBlock: parseInt(process.env.DEPLOYMENT_BLOCK || '0')
      },
      {
        address: contractAddresses.liquidationEngine,
        abi: LIQUIDATION_ENGINE_ABI,
        startBlock: parseInt(process.env.DEPLOYMENT_BLOCK || '0')
      }
    ],
    batchSize: 100,
    confirmationBlocks: 3,
    maxRetries: 3
  };
  
  const dbService = new DatabaseService(dbPool);
    // Create oracle service for price data
  let oracleService: OracleService | undefined;
  try {
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const redis = BlockchainConfig.getRedisInstance(); 
    const oracleConfig = {
      chainlinkAddress: process.env.CHAINLINK_ETH_USD_ADDRESS || '',
      backupSources: process.env.CHAINLINK_BACKUP_ADDRESSES?.split(',') || [],
      maxPriceAge: parseInt(process.env.ORACLE_MAX_PRICE_AGE || '3600'),
      cacheTimeout: parseInt(process.env.ORACLE_CACHE_TIMEOUT || '300'),
    };
    
    if (oracleConfig.chainlinkAddress) {
      oracleService = new OracleService(provider, redis, oracleConfig);
    }
  } catch (error) {
    loggerInstance.warn('Failed to create oracle service for event monitor:', error);
  }

  return new EventMonitorService(config, dbService, loggerInstance, oracleService);
}

// Usage in main application
export async function startEventMonitoring(): Promise<EventMonitorService> {
  // Validate required environment variables
  const requiredEnvVars = {
    DB_HOST: process.env.DB_HOST || 'localhost',
    DB_PORT: process.env.DB_PORT || '5432',
    DB_NAME: process.env.DB_NAME || 'stablecoin_db',
    DB_USER: process.env.DB_USER || 'stablecoin_user',
    DB_PASSWORD: process.env.DB_PASSWORD || '',
    RPC_URL: process.env.RPC_URL || 'http://127.0.0.1:8545',
    COLLATERAL_MANAGER_ADDRESS: process.env.COLLATERAL_MANAGER_ADDRESS || '',
    LIQUIDATION_ENGINE_ADDRESS: process.env.LIQUIDATION_ENGINE_ADDRESS || ''
  };

  const dbPool = new Pool({
    host: requiredEnvVars.DB_HOST,
    port: parseInt(requiredEnvVars.DB_PORT),
    database: requiredEnvVars.DB_NAME,
    user: requiredEnvVars.DB_USER,
    password: requiredEnvVars.DB_PASSWORD,
  });
  
  const eventMonitor = createEventMonitor(
    requiredEnvVars.RPC_URL,
    {
      collateralManager: requiredEnvVars.COLLATERAL_MANAGER_ADDRESS,
      liquidationEngine: requiredEnvVars.LIQUIDATION_ENGINE_ADDRESS
    },
    dbPool,
    logger
  );
  
  // Set up error handling
  eventMonitor.on('error', (error) => {
    logger.error('Event monitor error:', error);
  });
  
  eventMonitor.on('batchProcessed', (count) => {
    logger.info(`Processed ${count} events`);
  });
  
  await eventMonitor.start();
  return eventMonitor;
}
