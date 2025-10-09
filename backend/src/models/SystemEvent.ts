import { Pool, PoolClient } from 'pg';

export interface SystemEvent {
  id: number;
  contractAddress: string;
  eventName: string;
  blockNumber: number;
  transactionHash: string;
  logIndex: number;
  eventData: any; // JSONB data
  timestamp: Date;
  processed: boolean;
  createdAt: Date;
}

export interface CreateSystemEventData {
  contract_address: string;
  event_name: string;
  block_number: number;
  transaction_hash: string;
  log_index: number;
  event_data: string; // JSON string
  timestamp: Date;
  processed?: boolean;
}

/**
 * SystemEvent Model - Manages blockchain event storage and processing
 * 
 * This model handles:
 * - Raw blockchain event storage for audit trails
 * - Event deduplication using unique constraints
 * - Processing state tracking
 * - Blockchain reorganization recovery
 */
export class SystemEventModel {
  constructor(private db: Pool) {}

  /**
   * Insert a new blockchain event
   * Uses ON CONFLICT to prevent duplicates based on tx_hash + log_index
   */
  async insertEvent(eventData: CreateSystemEventData, trx?: PoolClient): Promise<SystemEvent | null> {
    const client = trx || this.db;
    const query = `
      INSERT INTO system_events (
        contract_address, event_name, block_number, transaction_hash,
        log_index, event_data, timestamp, processed
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (transaction_hash, log_index) DO NOTHING
      RETURNING *;
    `;

    const values = [
      eventData.contract_address,
      eventData.event_name,
      eventData.block_number,
      eventData.transaction_hash,
      eventData.log_index,
      eventData.event_data,
      eventData.timestamp,
      eventData.processed || false
    ];

    const result = await client.query(query, values);
    return result.rows[0] || null; // null if duplicate
  }

  /**
   * Get unprocessed events for batch processing
   * Ordered by block number and log index for correct processing sequence
   */
  async getUnprocessedEvents(limit: number = 100): Promise<SystemEvent[]> {
    const query = `
      SELECT * FROM system_events 
      WHERE processed = false 
      ORDER BY block_number ASC, log_index ASC 
      LIMIT $1
    `;
    const result = await this.db.query(query, [limit]);
    return result.rows;
  }

  /**
   * Mark an event as processed
   * Called after successful business logic processing
   */
  async markEventProcessed(id: number, trx?: PoolClient): Promise<void> {
    const client = trx || this.db;
    const query = 'UPDATE system_events SET processed = true WHERE id = $1';
    await client.query(query, [id]);
  }

  /**
   * Mark multiple events as processed in batch
   * More efficient for bulk operations
   */
  async markEventsProcessed(ids: number[], trx?: PoolClient): Promise<void> {
    if (ids.length === 0) return;
    
    const client = trx || this.db;
    const query = 'UPDATE system_events SET processed = true WHERE id = ANY($1)';
    await client.query(query, [ids]);
  }

  /**
   * Get all events for a specific block
   * Useful for reprocessing during reorganizations
   */
  async getEventsByBlock(blockNumber: number): Promise<SystemEvent[]> {
    const query = 'SELECT * FROM system_events WHERE block_number = $1 ORDER BY log_index ASC';
    const result = await this.db.query(query, [blockNumber]);
    return result.rows;
  }

  /**
   * Remove events after a specific block
   * Critical for handling blockchain reorganizations
   */
  async removeEventsAfterBlock(blockNumber: number, trx?: PoolClient): Promise<number> {
    const client = trx || this.db;
    const query = 'DELETE FROM system_events WHERE block_number > $1';
    const result = await client.query(query, [blockNumber]);
    return result.rowCount || 0;
  }

  /**
   * Get events by contract and optionally by event name
   * Useful for contract-specific monitoring and debugging
   */
  async getEventsByContract(
    contractAddress: string, 
    eventName?: string,
    limit: number = 100
  ): Promise<SystemEvent[]> {
    let query = 'SELECT * FROM system_events WHERE contract_address = $1';
    const params: any[] = [contractAddress];
    
    if (eventName) {
      query += ' AND event_name = $2';
      params.push(eventName);
      query += ` ORDER BY block_number DESC, log_index ASC LIMIT $3`;
      params.push(limit);
    } else {
      query += ` ORDER BY block_number DESC, log_index ASC LIMIT $2`;
      params.push(limit);
    }
    
    const result = await this.db.query(query, params);
    return result.rows;
  }

  /**
   * Get recent events for monitoring dashboard
   * Shows latest blockchain activity
   */
  async getRecentEvents(limit: number = 50): Promise<SystemEvent[]> {
    const query = `
      SELECT * FROM system_events 
      ORDER BY block_number DESC, log_index DESC 
      LIMIT $1
    `;
    const result = await this.db.query(query, [limit]);
    return result.rows;
  }

  /**
   * Get events in a block range
   * Useful for historical analysis and reprocessing
   */
  async getEventsByBlockRange(
    fromBlock: number, 
    toBlock: number,
    processed?: boolean
  ): Promise<SystemEvent[]> {
    let query = `
      SELECT * FROM system_events 
      WHERE block_number BETWEEN $1 AND $2
    `;
    const params: (number | boolean)[] = [fromBlock, toBlock];
    
    if (processed !== undefined) {
      query += ' AND processed = $3';
      params.push(processed);
    }
    
    query += ' ORDER BY block_number ASC, log_index ASC';
    
    const result = await this.db.query(query, params);
    return result.rows;
  }

  /**
   * Get event processing statistics
   * Useful for monitoring system health
   */
  async getEventStats(): Promise<{
    totalEvents: number;
    processedEvents: number;
    unprocessedEvents: number;
    latestBlock: number;
    oldestUnprocessedBlock: number | null;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total_events,
        COUNT(*) FILTER (WHERE processed = true) as processed_events,
        COUNT(*) FILTER (WHERE processed = false) as unprocessed_events,
        MAX(block_number) as latest_block,
        MIN(block_number) FILTER (WHERE processed = false) as oldest_unprocessed_block
      FROM system_events
    `;
    
    const result = await this.db.query(query);
    const row = result.rows[0];
    
    return {
      totalEvents: parseInt(row.total_events),
      processedEvents: parseInt(row.processed_events),
      unprocessedEvents: parseInt(row.unprocessed_events),
      latestBlock: parseInt(row.latest_block) || 0,
      oldestUnprocessedBlock: row.oldest_unprocessed_block ? parseInt(row.oldest_unprocessed_block) : null,
    };
  }

  /**
   * Reprocess events from a specific block
   * Marks events as unprocessed for reprocessing
   */
  async reprocessEventsFromBlock(blockNumber: number, trx?: PoolClient): Promise<number> {
    const client = trx || this.db;
    const query = 'UPDATE system_events SET processed = false WHERE block_number >= $1';
    const result = await client.query(query, [blockNumber]);
    return result.rowCount || 0;
  }
}