// backend/src/services/BlockchainService.ts
import { ethers } from 'ethers';
import { OracleService } from './OracleService';
import { TransactionService } from './TransactionService';
import { EventMonitorService } from './EventMonitorService';
import { logger } from '../middleware/logger';
import { Redis } from 'ioredis';

interface BlockchainConfig {
  rpcUrl: string;
  privateKey: string;
  contractAddresses: {
    stablecoin: string;
    collateralManager: string;
    priceOracle: string;
    liquidationEngine: string;
  };
  oracle: {
    chainlinkAddress: string;
    backupSources: string[];
    maxPriceAge: number;
    cacheTimeout: number;
  };
}

/**
 * Unified service for all blockchain interactions
 * Centralizes connection management, error handling, and retry logic
 */
export class BlockchainService {
  private provider!: ethers.Provider;
  private oracleService!: OracleService;
  private transactionService!: TransactionService;
  private eventMonitorService!: EventMonitorService;
  private redis: Redis;
  
  // Connection pool for multiple RPC endpoints
  private rpcEndpoints: string[];
  private currentEndpointIndex: number = 0;
  private connectionRetries: number = 0;
  private readonly MAX_CONNECTION_RETRIES = 3;

  constructor(config: BlockchainConfig, redis: Redis) {
    this.redis = redis;
    
    // Initialize with primary RPC endpoint
    this.rpcEndpoints = [config.rpcUrl];
    this.initializeProvider(config.rpcUrl);
    
    // Initialize services
    this.oracleService = new OracleService(
      this.provider,
      redis,
      config.oracle
    );
    
    this.transactionService = new TransactionService(
      this.provider,
      config.privateKey,
      this.oracleService,
      // DatabaseService would be injected here
      null as any
    );
 const monitorConfig = {
    rpcUrl: config.rpcUrl,
    contracts: [
      {
        address: config.contractAddresses.collateralManager,
        abi: [
          "event CollateralDeposited(address indexed user, uint256 amount)",
          "event StablecoinMinted(address indexed user, uint256 amount)",
          "event StablecoinRedeemed(address indexed user, uint256 amount)",
          "event CollateralWithdrawn(address indexed user, uint256 amount)"
        ],
        startBlock: parseInt(process.env.DEPLOYMENT_BLOCK || '0')
      },
      {
        address: config.contractAddresses.liquidationEngine,
        abi: [
          "event PositionLiquidated(address indexed user, address indexed liquidator, uint256 collateralAmount, uint256 debtAmount, uint256 penalty)"
        ],
        startBlock: parseInt(process.env.DEPLOYMENT_BLOCK || '0')
      }
    ],
    batchSize: 100,
    confirmationBlocks: 3,
    maxRetries: 3
  };
    this.eventMonitorService = new EventMonitorService(
      monitorConfig,
      // DatabaseService would be injected here
      null as any,
      logger
    );
  }

  /**
   * Initialize provider with connection monitoring
   */
  private initializeProvider(rpcUrl: string): void {
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    
    // Monitor connection health
    this.monitorConnection();
  }

  /**
   * Monitor blockchain connection health
   * Automatically switches to backup RPC if primary fails
   */
  private async monitorConnection(): Promise<void> {
    const checkConnection = async () => {
      try {
        await this.provider.getBlockNumber();
        this.connectionRetries = 0; // Reset on successful connection
        
        // Schedule next health check
        setTimeout(checkConnection, 30000); // Every 30 seconds
        
      } catch (error) {
        logger.error('Blockchain connection failed:', error);
        await this.handleConnectionFailure();
        
        // Retry sooner after failure
        setTimeout(checkConnection, 10000);
      }
    };

    checkConnection();
  }

  /**
   * Handle connection failures with automatic failover
   */
  private async handleConnectionFailure(): Promise<void> {
    this.connectionRetries++;
    
    if (this.connectionRetries >= this.MAX_CONNECTION_RETRIES) {
      // Try next RPC endpoint if available
      if (this.rpcEndpoints.length > 1) {
        this.currentEndpointIndex = (this.currentEndpointIndex + 1) % this.rpcEndpoints.length;
        const newEndpoint = this.rpcEndpoints[this.currentEndpointIndex];
        
        logger.info(`Switching to backup RPC: ${newEndpoint}`);
        this.initializeProvider(newEndpoint);
        this.connectionRetries = 0;
      } else {
        logger.error('All RPC endpoints failed, system degraded');
        // Implement alerting here
      }
    }
  }

  /**
   * Get current ETH/USD price with error handling
   */
  async getCurrentPrice(): Promise<{
    price: string;
    timestamp: number;
    source: string;
  }> {
    try {
      const priceData = await this.oracleService.getCurrentPrice();
      return {
        price: priceData.price,
        timestamp: priceData.timestamp,
        source: priceData.source
      };
    } catch (error) {
      logger.error('Failed to get current price:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Oracle service unavailable: ${errorMessage}`);
    }
  }

  /**
   * Submit transaction with unified error handling
   */
  async submitTransaction(
    request: any,
    userAddress: string,
    transactionType: string
  ): Promise<string> {
    try {
      return await this.transactionService.submitTransaction(
        request,
        userAddress,
        transactionType
      );
    } catch (error) {
      logger.error('Transaction submission failed:', error);
      
      // Check if it's a connection issue
      if (this.isConnectionError(error)) {
        await this.handleConnectionFailure();
        // Retry once with new connection
        return await this.transactionService.submitTransaction(
          request,
          userAddress,
          transactionType
        );
      }
      
      throw error;
    }
  }

  /**
   * Get transaction status with retry logic
   */
  async getTransactionStatus(txHash: string): Promise<any> {
    let retries = 0;
    const maxRetries = 3;
    
    while (retries < maxRetries) {
      try {
        return await this.transactionService.getTransactionStatus(txHash);
      } catch (error) {
        retries++;
        if (retries >= maxRetries) {
          throw error;
        }
        
        logger.warn(`Transaction status retry ${retries}:`, error);
        await this.delay(2000 * retries); // Exponential backoff
      }
    }
  }

  /**
   * Start event monitoring with error recovery
   */
  async startEventMonitoring(): Promise<void> {
    try {
      await this.eventMonitorService.start();
      logger.info('Event monitoring started successfully');
    } catch (error) {
      logger.error('Failed to start event monitoring:', error);
      
      // Retry with exponential backoff
      setTimeout(() => {
        this.startEventMonitoring();
      }, 10000);
    }
  }

  /**
   * Check overall system health
   */
  async getSystemHealth(): Promise<{
    blockchain: boolean;
    oracle: boolean;
    eventMonitoring: boolean;
    lastBlockNumber: number;
    lastPriceUpdate: number;
  }> {
    const health = {
      blockchain: false,
      oracle: false,
      eventMonitoring: false,
      lastBlockNumber: 0,
      lastPriceUpdate: 0
    };

    try {
      // Check blockchain connection
      health.lastBlockNumber = await this.provider.getBlockNumber();
      health.blockchain = true;
    } catch (error) {
      logger.error('Blockchain health check failed:', error);
    }

    try {
      // Check oracle health
      const oracleHealth = await this.oracleService.checkOracleHealth();
      health.oracle = oracleHealth.primary;
      health.lastPriceUpdate = oracleHealth.lastUpdate;
    } catch (error) {
      logger.error('Oracle health check failed:', error);
    }

    try {
      // Check event monitoring
    const monitorHealth = this.eventMonitorService.getHealthStatus();
    health.eventMonitoring = monitorHealth.isRunning;
    } catch (error) {
      logger.error('Event monitoring health check failed:', error);
    }

    return health;
  }

  // Helper methods
  private isConnectionError(error: any): boolean {
    const connectionErrors = [
      'NETWORK_ERROR',
      'TIMEOUT',
      'CONNECTION_REFUSED',
      'ECONNREFUSED'
    ];
    
    return connectionErrors.some(errorType => 
      error.message?.includes(errorType) || error.code === errorType
    );
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
