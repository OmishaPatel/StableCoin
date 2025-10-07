import { Pool, PoolConfig } from 'pg';
import { config } from './index';

export class DatabaseConfig {
  private static instance: Pool;

  public static getInstance(): Pool {
    if (!DatabaseConfig.instance) {
      const poolConfig: PoolConfig = {
        host: config.database.host,
        port: config.database.port,
        database: config.database.name,
        user: config.database.user,
        password: config.database.password,
        // Connection pool settings optimized for blockchain event processing
        max: 20, // Maximum number of connections
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 2000,
        // Enable SSL in production for security
        ssl: config.environment === 'production' ? { rejectUnauthorized: false } : false,
      };

      // Debug logging
      console.log('🔍 Database connection config:', {
        host: poolConfig.host,
        port: poolConfig.port,
        database: poolConfig.database,
        user: poolConfig.user,
        password: poolConfig.password ? '***' : 'undefined'
      });

      DatabaseConfig.instance = new Pool(poolConfig);

      
      DatabaseConfig.instance.on('error', (err) => {
        console.error('Unexpected error on idle client', err);
        process.exit(-1);
      });
    }

    return DatabaseConfig.instance;
  }

  // Graceful shutdown for database connections
  public static async close(): Promise<void> {
    if (DatabaseConfig.instance) {
      await DatabaseConfig.instance.end();
    }
  }
}
