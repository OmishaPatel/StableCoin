import { ethers } from 'ethers';
import { config } from './index';
import { Redis } from 'ioredis';
import { BlockchainService } from '../services/BlockchainService';

export class BlockchainConfig {
  private static provider: ethers.JsonRpcProvider;
  private static signer: ethers.Wallet;
  private static blockchainService: BlockchainService | null = null;
  private static redisInstance: Redis | null = null;

  public static getProvider(): ethers.JsonRpcProvider {
    if (!BlockchainConfig.provider) {
      // Use different RPC endpoints for different networks
      const rpcUrl = config.blockchain.rpcUrl;
      BlockchainConfig.provider = new ethers.JsonRpcProvider(rpcUrl);

      // Set up provider event listeners for connection monitoring
      BlockchainConfig.provider.on('error', (error) => {
        console.error('Blockchain provider error:', error);
      });
    }

    return BlockchainConfig.provider;
  }

  public static getSigner(): ethers.Wallet {
    if (!BlockchainConfig.signer) {
      const provider = BlockchainConfig.getProvider();
      BlockchainConfig.signer = new ethers.Wallet(config.blockchain.privateKey, provider);
    }

    return BlockchainConfig.signer;
  }

  // Get contract instances with proper typing
  public static getContract(address: string, abi: any): ethers.Contract {
    const signer = BlockchainConfig.getSigner();
    return new ethers.Contract(address, abi, signer);
  }
    public static getRedisInstance(): Redis {
    if (!BlockchainConfig.redisInstance) {
      const redisHost = process.env.REDIS_HOST || 'localhost';
      const redisPort = parseInt(process.env.REDIS_PORT || '6379');
      
      console.log(`Connecting to Redis at ${redisHost}:${redisPort}`);
      
      BlockchainConfig.redisInstance = new Redis({
        host: redisHost,
        port: redisPort,
        retryStrategy: (times) => {
          const delay = Math.min(times * 50, 2000);
          return delay;
        },
        maxRetriesPerRequest: 3,
        lazyConnect: false,
      });

      BlockchainConfig.redisInstance.on('connect', () => {
        console.log('✅ Redis connected successfully');
      });

      BlockchainConfig.redisInstance.on('error', (err) => {
        console.error('❌ Redis connection error:', err.message);
      });
    }
    return BlockchainConfig.redisInstance;
  }

  public static getBlockchainService(): BlockchainService {
    if (!BlockchainConfig.blockchainService) {
      const blockchainConfig = {
        rpcUrl: process.env.RPC_URL || 'http://127.0.0.1:8545',
        privateKey: process.env.PRIVATE_KEY || '',
        contractAddresses: {
          stablecoin: process.env.STABLECOIN_TOKEN_ADDRESS || '',
          collateralManager: process.env.COLLATERAL_MANAGER_ADDRESS || '',
          priceOracle: process.env.PRICE_ORACLE_ADDRESS || '',
          liquidationEngine: process.env.LIQUIDATION_ENGINE_ADDRESS || '',
        },
        oracle: {
          chainlinkAddress: process.env.CHAINLINK_ETH_USD_ADDRESS || '',
          backupSources: process.env.CHAINLINK_BACKUP_ADDRESSES?.split(',') || [],
          maxPriceAge: parseInt(process.env.ORACLE_MAX_PRICE_AGE || '3600'),
          cacheTimeout: parseInt(process.env.ORACLE_CACHE_TIMEOUT || '300'),
        },
      };

      const redis = BlockchainConfig.getRedisInstance();
      BlockchainConfig.blockchainService = new BlockchainService(blockchainConfig, redis);
    }
    return BlockchainConfig.blockchainService;
  }

  public static async closeConnections(): Promise<void> {
    if (BlockchainConfig.redisInstance) {
      await BlockchainConfig.redisInstance.quit();
      BlockchainConfig.redisInstance = null;
    }
    BlockchainConfig.blockchainService = null;
  }

}
