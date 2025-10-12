// backend/src/services/OracleService.ts
import { ethers } from 'ethers';
import { logger } from '../middleware/logger';
import { Redis } from 'ioredis';

interface PriceData {
  price: string;
  decimals: number;
  timestamp: number;
  roundId: string;
  source: string;
}

interface OracleConfig {
  chainlinkAddress: string;
  backupSources: string[];
  maxPriceAge: number; // seconds
  cacheTimeout: number; // seconds
}

export class OracleService {
  private provider: ethers.Provider;
  private redis: Redis;
  private config: OracleConfig;
  
  // Chainlink AggregatorV3Interface ABI
  private readonly AGGREGATOR_ABI = [
    "function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
    "function decimals() external view returns (uint8)",
    "function description() external view returns (string)"
  ];

  constructor(
    provider: ethers.Provider,
    redis: Redis,
    config: OracleConfig
  ) {
    this.provider = provider;
    this.redis = redis;
    this.config = config;
  }

  /**
   * Get current ETH/USD price with caching and validation
   * This is the main method used throughout the system
   */
  async getCurrentPrice(): Promise<PriceData> {
    const cacheKey = 'eth_usd_price';
    
    try {
      // Try cache first for performance
      const cachedPrice = await this.redis.get(cacheKey);
      if (cachedPrice) {
        const parsed = JSON.parse(cachedPrice);
        if (this.isPriceDataFresh(parsed)) {
          logger.info('Returning cached price data');
          return parsed;
        }
      }

      // Fetch from primary source (Chainlink)
      const priceData = await this.fetchFromChainlink();
      
      // Validate price data
      if (!this.validatePriceData(priceData)) {
        throw new Error('Invalid price data from Chainlink');
      }

      // Cache the result (handle BigInt serialization)
      await this.redis.setex(
        cacheKey, 
        this.config.cacheTimeout, 
        JSON.stringify(priceData, (key, value) => 
          typeof value === 'bigint' ? value.toString() : value
        )
      );

      logger.info(`Fetched fresh price: $${priceData.price}`);
      return priceData;

    } catch (error) {
      logger.error('Primary oracle failed, trying backup sources', error);
      return await this.fetchFromBackupSources();
    }
  }

  /**
   * Fetch price from Chainlink oracle
   * This demonstrates direct blockchain interaction for price data
   */
  private async fetchFromChainlink(): Promise<PriceData> {
    const contract = new ethers.Contract(
      this.config.chainlinkAddress,
      this.AGGREGATOR_ABI,
      this.provider
    );

    try {
      const [roundId, answer, , updatedAt] = 
        await contract.latestRoundData();
      
      const decimals = await contract.decimals();
      
      // Convert from Chainlink format (8 decimals) to standard format
      const price = ethers.formatUnits(answer, decimals);
      
      return {
        price,
        decimals,
        timestamp: Number(updatedAt),
        roundId: roundId.toString(),
        source: 'chainlink'
      };
    } catch (error) {
      logger.error('Chainlink oracle query failed', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Chainlink oracle error: ${errorMessage}`);
    }
  }

  /**
   * Backup oracle sources for redundancy
   * In production, this might include multiple Chainlink feeds or other oracles
   */
  private async fetchFromBackupSources(): Promise<PriceData> {
    for (const backupAddress of this.config.backupSources) {
      try {
        const contract = new ethers.Contract(
          backupAddress,
          this.AGGREGATOR_ABI,
          this.provider
        );

        const [roundId, answer, , updatedAt] = 
          await contract.latestRoundData();
        const decimals = await contract.decimals();
        const price = ethers.formatUnits(answer, decimals);

        const priceData = {
          price,
          decimals,
          timestamp: Number(updatedAt),
          roundId: roundId.toString(),
          source: `backup-${backupAddress.slice(0, 8)}`
        };

        if (this.validatePriceData(priceData)) {
          logger.info(`Using backup oracle: ${backupAddress}`);
          return priceData;
        }
      } catch (error) {
        logger.warn(`Backup oracle ${backupAddress} failed`, error);
        continue;
      }
    }

    throw new Error('All oracle sources failed');
  }

  /**
   * Validate price data for freshness and reasonableness
   * Critical for preventing oracle manipulation attacks
   */
  private validatePriceData(data: PriceData): boolean {
    const now = Math.floor(Date.now() / 1000);
    const age = now - data.timestamp;

    // Check if data is too old
    if (age > this.config.maxPriceAge) {
      logger.warn(`Price data too old: ${age}s > ${this.config.maxPriceAge}s`);
      return false;
    }

    // Check if price is reasonable (basic sanity check)
    const price = parseFloat(data.price);
    if (price <= 0 || price > 100000) { // ETH price bounds
      logger.warn(`Price out of reasonable range: $${price}`);
      return false;
    }

    return true;
  }

  /**
   * Check if cached price data is still fresh
   */
  private isPriceDataFresh(data: PriceData): boolean {
    const now = Math.floor(Date.now() / 1000);
    const age = now - data.timestamp;
    return age <= this.config.maxPriceAge;
  }

  /**
   * Monitor oracle health and emit alerts
   * Used by monitoring systems to track oracle reliability
   */
  async checkOracleHealth(): Promise<{
    primary: boolean;
    backups: boolean[];
    lastUpdate: number;
  }> {
    const health = {
      primary: false,
      backups: [] as boolean[],
      lastUpdate: 0
    };

    try {
      const priceData = await this.fetchFromChainlink();
      health.primary = this.validatePriceData(priceData);
      health.lastUpdate = priceData.timestamp;
    } catch (error) {
      logger.error('Primary oracle health check failed', error);
    }

    // Check backup sources
    for (const backup of this.config.backupSources) {
      try {
        const contract = new ethers.Contract(backup, this.AGGREGATOR_ABI, this.provider);
        const [, , , updatedAt] = await contract.latestRoundData();
        const age = Math.floor(Date.now() / 1000) - Number(updatedAt);
        health.backups.push(age <= this.config.maxPriceAge);
      } catch (error) {
        health.backups.push(false);
      }
    }

    return health;
  }
}
