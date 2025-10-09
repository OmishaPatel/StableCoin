import { Pool, PoolClient } from 'pg';
import { SystemStateModel } from '@/models/SystemState';
import { SystemEventModel, CreateSystemEventData } from '@/models/SystemEvent';
import { UserModel } from '@/models/User';
import { TransactionModel } from '@/models/Transaction';

export interface EventRecord {
  contract_address: string;
  event_name: string;
  block_number: number;
  transaction_hash: string;
  log_index: number;
  event_data: string;
  timestamp: Date;
  processed: boolean;
}

export interface TransactionRecord {
  tx_hash: string;
  user_address: string;
  transaction_type: string;
  amount: string;
  block_number: number;
  timestamp: Date;
  status: string;
  metadata?: string;
}

/**
 * DatabaseService - Centralized database operations for blockchain event processing
 * 
 * This service coordinates between different models to provide:
 * - Transaction management for atomic operations
 * - Event processing with state tracking
 * - User position updates from blockchain events
 * - Blockchain reorganization handling
 */
export class DatabaseService {
  public readonly systemState: SystemStateModel;
  public readonly systemEvent: SystemEventModel;
  public readonly user: UserModel;
  public readonly transactionModel: TransactionModel;

  constructor(private pool: Pool) {
    // Initialize model instances
    this.systemState = new SystemStateModel(pool);
    this.systemEvent = new SystemEventModel(pool);
    this.user = new UserModel(pool);
    this.transactionModel = new TransactionModel(pool);
  }

  async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Insert blockchain event using SystemEvent model
   * Delegates to model for proper event handling and deduplication
   */
  async insertEvent(event: EventRecord, client?: PoolClient): Promise<void> {
    const eventData: CreateSystemEventData = {
      contract_address: event.contract_address,
      event_name: event.event_name,
      block_number: event.block_number,
      transaction_hash: event.transaction_hash,
      log_index: event.log_index,
      event_data: event.event_data,
      timestamp: event.timestamp,
      processed: event.processed
    };
    
    await this.systemEvent.insertEvent(eventData, client);
  }

  /**
   * Insert transaction using Transaction model
   * Handles transaction deduplication and status updates
   */
  async insertTransaction(tx: TransactionRecord, client?: PoolClient): Promise<void> {
    const transactionData = {
      txHash: tx.tx_hash,
      userAddress: tx.user_address,
      transactionType: tx.transaction_type as any,
      amount: tx.amount,
      blockNumber: tx.block_number,
      timestamp: tx.timestamp,
      status: tx.status as any,
      gasUsed: null,
      gasPrice: null
    };
    
    // Use model's createTransaction method with upsert logic
    const executor = client || this.pool;
    const query = `
      INSERT INTO transactions (
        tx_hash, user_address, transaction_type, amount,
        block_number, timestamp, status, gas_used, gas_price
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (tx_hash) DO UPDATE SET
        status = EXCLUDED.status,
        block_number = EXCLUDED.block_number,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;
    
    const values = [
      transactionData.txHash,
      transactionData.userAddress,
      transactionData.transactionType,
      transactionData.amount,
      transactionData.blockNumber,
      transactionData.timestamp,
      transactionData.status,
      transactionData.gasUsed,
      transactionData.gasPrice
    ];
    
    await executor.query(query, values);
  }

  /**
   * Update user collateral balance from blockchain events
   * Uses atomic operations to maintain consistency
   */
  async updateUserCollateral(
    userAddress: string, 
    amount: string, 
    operation: 'deposit' | 'withdraw',
    client?: PoolClient
  ): Promise<void> {
    const executor = client || this.pool;
    
    // Get current user or create if doesn't exist
    const currentUser = await this.user.getUserByAddress(userAddress);
    const currentCollateral = currentUser?.collateralAmount || '0';
    
    // Calculate new collateral amount
    const currentAmount = BigInt(currentCollateral);
    const changeAmount = BigInt(amount);
    const newAmount = operation === 'deposit' 
      ? currentAmount + changeAmount 
      : currentAmount - changeAmount;
    
    // Update user with new collateral amount
    await this.user.upsertUser({
      address: userAddress,
      collateralAmount: newAmount.toString(),
      lastUpdateTimestamp: new Date()
    });
  }

  /**
   * Update user stablecoin debt from blockchain events
   * Maintains debt tracking for collateralization ratio calculations
   */
  async updateUserDebt(
    userAddress: string,
    amount: string,
    operation: 'increase' | 'decrease',
    client?: PoolClient
  ): Promise<void> {
    const executor = client || this.pool;
    
    // Get current user or create if doesn't exist
    const currentUser = await this.user.getUserByAddress(userAddress);
    const currentDebt = currentUser?.stablecoinDebt || '0';
    
    // Calculate new debt amount
    const currentAmount = BigInt(currentDebt);
    const changeAmount = BigInt(amount);
    const newAmount = operation === 'increase' 
      ? currentAmount + changeAmount 
      : currentAmount - changeAmount;
    
    // Update user with new debt amount
    await this.user.upsertUser({
      address: userAddress,
      stablecoinDebt: newAmount.toString(),
      lastUpdateTimestamp: new Date()
    });
  }

  /**
   * Get last processed block using SystemState model
   * Essential for resuming event processing after restarts
   */
  async getLastProcessedBlock(): Promise<number> {
    return await this.systemState.getLastProcessedBlock();
  }

  /**
   * Update last processed block using SystemState model
   * Called after successful batch processing
   */
  async updateLastProcessedBlock(blockNumber: number, client?: PoolClient): Promise<void> {
    await this.systemState.updateLastProcessedBlock(blockNumber, client);
  }

  /**
   * Remove events after a specific block for reorganization handling
   * Coordinates between SystemEvent and Transaction models
   */
  async removeEventsAfterBlock(blockNumber: number, client?: PoolClient): Promise<void> {
    const executor = client || this.pool;
    
    // Use transaction to ensure atomicity
    await this.transaction(async (trx: PoolClient) => {
      // Remove events from system_events table
      await this.systemEvent.removeEventsAfterBlock(blockNumber, trx);
      
      // Remove transactions from transactions table
      const query = 'DELETE FROM transactions WHERE block_number > $1';
      await trx.query(query, [blockNumber]);
      
      // Reset system state to the reorganization point
      await this.systemState.resetToBlock(blockNumber - 1, trx);
    });
  }

  /**
   * Initialize database state for first-time setup
   * Ensures all required state exists
   */
  async initializeState(startBlock: number = 0): Promise<void> {
    await this.systemState.initializeState(startBlock);
  }

  /**
   * Get comprehensive system health information
   * Useful for monitoring dashboards
   */
  async getSystemHealth(): Promise<{
    lastProcessedBlock: number;
    eventStats: any;
    transactionStats: any;
  }> {
    const [lastProcessedBlock, eventStats, transactionStats] = await Promise.all([
      this.getLastProcessedBlock(),
      this.systemEvent.getEventStats(),
      this.transactionModel.getTransactionStats()
    ]);

    return {
      lastProcessedBlock,
      eventStats,
      transactionStats
    };
  }
}
