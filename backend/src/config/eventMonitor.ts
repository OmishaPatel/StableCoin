import { EventMonitorService } from '../services/EventMonitorService';
import { DatabaseService } from '../services/DatabaseService';
import { logger } from '../middleware/logger';
import { Pool } from 'pg';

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
  return new EventMonitorService(config, dbService, loggerInstance);
}

// Usage in main application
export async function startEventMonitoring(): Promise<EventMonitorService> {
  const dbPool = new Pool({
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  });
  
  const eventMonitor = createEventMonitor(
    process.env.RPC_URL!,
    {
      collateralManager: process.env.COLLATERAL_MANAGER_ADDRESS!,
      liquidationEngine: process.env.LIQUIDATION_ENGINE_ADDRESS!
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
