import { Pool, PoolClient } from 'pg';
import { SystemStateModel } from '../models/SystemState';
import { SystemEventModel, CreateSystemEventData } from '../models/SystemEvent';
import { UserModel } from '../models/User';
import { TransactionModel } from '../models/Transaction';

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
        block_number = EXCLUDED.block_number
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
    operation: 'deposit' | 'withdraw' | 'sync',
    ethPrice?: number,
    client?: PoolClient
  ): Promise<void> {
    try {
      // Use the transaction client if provided, otherwise use pool
      const executor = client || this.pool;
      
      // Get current user within the same transaction context
      const userQuery = 'SELECT * FROM users WHERE address = $1';
      const userResult = await executor.query(userQuery, [userAddress.toLowerCase()]);
      const currentUser = userResult.rows[0];
      
      const currentCollateral = currentUser?.collateral_amount || '0';
      
      let newAmountEth: string;
      
      if (operation === 'sync') {
        // For sync operation, amount is already in wei - set it directly
        newAmountEth = (Number(BigInt(amount)) / 1e18).toString();
      } else {
        // Calculate new collateral amount using BigInt for precision
        const currentAmount = BigInt(parseFloat(currentCollateral) * 1e18); // Convert to wei
        const changeAmount = BigInt(amount);
        const newAmount = operation === 'deposit' 
          ? currentAmount + changeAmount 
          : currentAmount - changeAmount;
        
        // Ensure amount doesn't go negative
        if (newAmount < 0n) {
          throw new Error(`Insufficient collateral: trying to ${operation} ${amount} but only have ${currentCollateral}`);
        }
        
        // Convert back to ETH units (from wei)
        newAmountEth = (Number(newAmount) / 1e18).toString();
      }
      
      // Calculate collateralization ratio using real ETH price
      // Ratio = (collateral * ETH_price / debt) * 100
      const debt = parseFloat(currentUser?.stablecoin_debt || '0');
      let collateralizationRatio: number | null = null;
      
      if (debt > 0 && parseFloat(newAmountEth) > 0 && ethPrice) {
        const collateralValue = parseFloat(newAmountEth) * ethPrice;
        collateralizationRatio = (collateralValue / debt) * 100;
        console.log(`Calculated collateralization ratio: ${collateralizationRatio}% (collateral: ${newAmountEth} ETH @ $${ethPrice}, debt: ${debt} SUSD)`);
      } else {
        console.log(`Cannot calculate ratio - debt: ${debt}, collateral: ${newAmountEth}, ethPrice: ${ethPrice}`);
      }
      
      // Update user with new collateral amount using the same transaction
      const upsertQuery = `
        INSERT INTO users (address, collateral_amount, stablecoin_debt, collateralization_ratio, is_active, last_update_timestamp)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (address) DO UPDATE SET
          collateral_amount = EXCLUDED.collateral_amount,
          collateralization_ratio = EXCLUDED.collateralization_ratio,
          last_update_timestamp = EXCLUDED.last_update_timestamp,
          is_active = EXCLUDED.is_active
      `;
      
      await executor.query(upsertQuery, [
        userAddress.toLowerCase(),
        newAmountEth,
        currentUser?.stablecoin_debt || '0',
        collateralizationRatio,
        true,
        new Date()
      ]);
      
      if (operation === 'sync') {
        console.log(`Synced user ${userAddress} collateral: ${currentCollateral} -> ${newAmountEth} (blockchain sync)`);
      } else {
        console.log(`Updated user ${userAddress} collateral: ${currentCollateral} -> ${newAmountEth} (${operation} ${amount})`);
      }
    } catch (error) {
      console.error(`Error updating user collateral for ${userAddress}:`, error);
      throw error;
    }
  }

  /**
   * Update user stablecoin debt from blockchain events
   * Maintains debt tracking for collateralization ratio calculations
   */
  async updateUserDebt(
    userAddress: string,
    amount: string,
    operation: 'increase' | 'decrease',
    ethPrice?: number,
    client?: PoolClient
  ): Promise<void> {
    try {
      // Use the transaction client if provided, otherwise use pool
      const executor = client || this.pool;
      
      // Get current user within the same transaction context
      const userQuery = 'SELECT * FROM users WHERE address = $1';
      const userResult = await executor.query(userQuery, [userAddress.toLowerCase()]);
      const currentUser = userResult.rows[0];
      
      const currentDebt = currentUser?.stablecoin_debt || '0';
      
      // Convert current debt from token units to wei for calculation
      const currentDebtWei = BigInt(parseFloat(currentDebt) * 1e18);
      const changeAmountWei = BigInt(amount);
      const newAmountWei = operation === 'increase' 
        ? currentDebtWei + changeAmountWei 
        : currentDebtWei - changeAmountWei;
      
      // Ensure amount doesn't go negative
      if (newAmountWei < 0n) {
        throw new Error(`Insufficient debt: trying to ${operation} ${amount} but only have ${currentDebt} (${currentDebtWei} wei)`);
      }
      
      // Convert back to token units for database storage
      const newAmountTokens = (Number(newAmountWei) / 1e18).toString();
      
      // Calculate collateralization ratio using real ETH price
      const collateral = parseFloat(currentUser?.collateral_amount || '0');
      let collateralizationRatio: number | null = null;
      
      if (parseFloat(newAmountTokens) > 0 && collateral > 0 && ethPrice) {
        const collateralValue = collateral * ethPrice;
        collateralizationRatio = (collateralValue / parseFloat(newAmountTokens)) * 100;
        console.log(`Calculated collateralization ratio: ${collateralizationRatio}% (collateral: ${collateral} ETH @ $${ethPrice}, debt: ${newAmountTokens} SUSD)`);
      } else {
        console.log(`Cannot calculate ratio - debt: ${newAmountTokens}, collateral: ${collateral}, ethPrice: ${ethPrice}`);
      }
      
      // Update user with new debt amount using the same transaction
      const upsertQuery = `
        INSERT INTO users (address, collateral_amount, stablecoin_debt, collateralization_ratio, is_active, last_update_timestamp)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (address) DO UPDATE SET
          stablecoin_debt = EXCLUDED.stablecoin_debt,
          collateralization_ratio = EXCLUDED.collateralization_ratio,
          last_update_timestamp = EXCLUDED.last_update_timestamp,
          is_active = EXCLUDED.is_active
      `;
      
      await executor.query(upsertQuery, [
        userAddress.toLowerCase(),
        currentUser?.collateral_amount || '0',
        newAmountTokens,
        collateralizationRatio,
        true,
        new Date()
      ]);
      
      console.log(`Updated user ${userAddress} debt: ${currentDebt} -> ${newAmountTokens} (${operation} ${amount} wei)`);
    } catch (error) {
      console.error(`Error updating user debt for ${userAddress}:`, error);
      throw error;
    }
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
  async storeTransaction(transactionData: any): Promise<void> {
  // Use existing insertTransaction method
  await this.insertTransaction({
    tx_hash: transactionData.txHash,
    user_address: transactionData.userAddress,
    transaction_type: transactionData.transactionType,
    amount: transactionData.amount,
    block_number: 0, // Will be updated when confirmed
    timestamp: transactionData.timestamp,
    status: transactionData.status,
    metadata: JSON.stringify({
      gasLimit: transactionData.gasLimit,
      maxFeePerGas: transactionData.maxFeePerGas
    })
  });
}

async updateTransactionStatus(txHash: string, statusUpdate: any): Promise<void> {
  const query = `
    UPDATE transactions 
    SET status = $2, block_number = $3, gas_used = $4, gas_price = $5
    WHERE tx_hash = $1
  `;
  await this.pool.query(query, [
    txHash,
    statusUpdate.status,
    statusUpdate.blockNumber || null,
    statusUpdate.gasUsed || null,
    statusUpdate.effectiveGasPrice || null
  ]);
}

async getUserPosition(userAddress: string): Promise<any> {
  const query = 'SELECT * FROM users WHERE address = $1';
  const result = await this.pool.query(query, [userAddress.toLowerCase()]);
  return result.rows[0] || null;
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
