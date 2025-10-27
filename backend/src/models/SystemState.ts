import { Pool, PoolClient } from 'pg';

export interface SystemState {
  id: number;
  lastProcessedBlock: number;
  updatedAt: Date;
}

/**
 * SystemState Model - Manages blockchain synchronization state
 * 
 * This model implements a singleton pattern to track the last processed
 * block number for event monitoring. Critical for:
 * - Resuming event processing after restarts
 * - Handling blockchain reorganizations
 * - Ensuring no events are missed or duplicated
 */
export class SystemStateModel {
  constructor(private db: Pool) {}

  /**
   * Get the last processed block number
   * Returns 0 if no state exists (first run)
   */
  async getLastProcessedBlock(): Promise<number> {
    const query = 'SELECT last_processed_block FROM system_state WHERE id = 1';
    const result = await this.db.query(query);
    const value = result.rows[0]?.last_processed_block || 0;
    // Ensure we return a number, not a string
    return typeof value === 'string' ? parseInt(value, 10) : value;
  }

  /**
   * Update the last processed block number
   * Uses upsert pattern to handle first-time initialization
   */
  async updateLastProcessedBlock(blockNumber: number, trx?: PoolClient): Promise<void> {
    const executor = trx || this.db;
    const query = `
      INSERT INTO system_state (id, last_processed_block, updated_at) 
      VALUES (1, $1, CURRENT_TIMESTAMP)
      ON CONFLICT (id) 
      DO UPDATE SET 
        last_processed_block = EXCLUDED.last_processed_block,
        updated_at = CURRENT_TIMESTAMP
    `;
    await executor.query(query, [blockNumber]);
  }

  /**
   * Get complete system state record
   * Useful for monitoring and debugging
   */
  async getSystemState(): Promise<SystemState | null> {
    const query = 'SELECT * FROM system_state WHERE id = 1';
    const result = await this.db.query(query);
    return result.rows[0] || null;
  }

  /**
   * Initialize system state if it doesn't exist
   * Called during application startup
   */
  async initializeState(startBlock: number = 0): Promise<SystemState> {
    const query = `
      INSERT INTO system_state (id, last_processed_block, updated_at)
      VALUES (1, $1, CURRENT_TIMESTAMP)
      ON CONFLICT (id) DO NOTHING
      RETURNING *;
    `;
    const result = await this.db.query(query, [startBlock]);
    
    // If no rows returned, state already exists - fetch it
    if (result.rows.length === 0) {
      return await this.getSystemState() as SystemState;
    }
    
    return result.rows[0];
  }

  /**
   * Reset state to a specific block (used for reorganizations)
   * WARNING: This will cause reprocessing of events
   */
  async resetToBlock(blockNumber: number, trx?: PoolClient): Promise<void> {
    await this.updateLastProcessedBlock(blockNumber, trx);
  }
}