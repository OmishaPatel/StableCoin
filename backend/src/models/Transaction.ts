import { Pool } from 'pg';

export interface Transaction {
  id: number;
  txHash: string;
  userAddress: string;
  transactionType: 'mint' | 'redeem' | 'deposit' | 'withdraw' | 'liquidate';
  amount: string;
  blockNumber: number;
  timestamp: Date;
  gasUsed?: number | null;
  gasPrice?: string | null; // In wei, using string for precision
  status: 'pending' | 'confirmed' | 'failed';
  createdAt: Date;
}

export class TransactionModel {
  constructor(private db: Pool) {}

  async createTransaction(transactionData: Omit<Transaction, 'id' | 'createdAt'>): Promise<Transaction> {
    const query = `
      INSERT INTO transactions (
        tx_hash, user_address, transaction_type, amount, 
        block_number, timestamp, gas_used, gas_price, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *;
    `;

    const values = [
      transactionData.txHash,
      transactionData.userAddress.toLowerCase(),
      transactionData.transactionType,
      transactionData.amount,
      transactionData.blockNumber,
      transactionData.timestamp,
      transactionData.gasUsed,
      transactionData.gasPrice,
      transactionData.status
    ];

    const result = await this.db.query(query, values);
    return result.rows[0];
  }

  // Get transaction by hash
  async getTransactionByHash(txHash: string): Promise<Transaction | null> {
    const query = 'SELECT * FROM transactions WHERE tx_hash = $1';
    const result = await this.db.query(query, [txHash]);
    return result.rows[0] || null;
  }

  // Get transactions by user address
  async getTransactionsByUser(userAddress: string, limit: number = 50, offset: number = 0): Promise<Transaction[]> {
    const query = `
      SELECT * FROM transactions 
      WHERE user_address = $1 
      ORDER BY timestamp DESC 
      LIMIT $2 OFFSET $3
    `;
    const result = await this.db.query(query, [userAddress.toLowerCase(), limit, offset]);
    return result.rows;
  }

  // Get transactions by type
  async getTransactionsByType(transactionType: string, limit: number = 100): Promise<Transaction[]> {
    const query = `
      SELECT * FROM transactions 
      WHERE transaction_type = $1 
      ORDER BY timestamp DESC 
      LIMIT $2
    `;
    const result = await this.db.query(query, [transactionType, limit]);
    return result.rows;
  }

  // Update transaction status (for pending -> confirmed/failed)
  async updateTransactionStatus(txHash: string, status: 'confirmed' | 'failed', gasUsed?: number): Promise<Transaction | null> {
    const query = `
      UPDATE transactions 
      SET status = $1, gas_used = COALESCE($2, gas_used)
      WHERE tx_hash = $3
      RETURNING *;
    `;
    const result = await this.db.query(query, [status, gasUsed, txHash]);
    return result.rows[0] || null;
  }

  // Get recent transactions for system monitoring
  async getRecentTransactions(limit: number = 20): Promise<Transaction[]> {
    const query = `
      SELECT * FROM transactions 
      ORDER BY timestamp DESC 
      LIMIT $1
    `;
    const result = await this.db.query(query, [limit]);
    return result.rows;
  }

  // Get transaction statistics
  async getTransactionStats(): Promise<{
    totalTransactions: number;
    pendingTransactions: number;
    failedTransactions: number;
    totalVolume: string;
  }> {
    const query = `
      SELECT 
        COUNT(*) as total_transactions,
        COUNT(*) FILTER (WHERE status = 'pending') as pending_transactions,
        COUNT(*) FILTER (WHERE status = 'failed') as failed_transactions,
        COALESCE(SUM(CAST(amount AS DECIMAL)), 0) as total_volume
      FROM transactions
    `;
    const result = await this.db.query(query);
    const row = result.rows[0];
    
    return {
      totalTransactions: parseInt(row.total_transactions),
      pendingTransactions: parseInt(row.pending_transactions),
      failedTransactions: parseInt(row.failed_transactions),
      totalVolume: row.total_volume.toString(),
    };
  }

  // Get transactions in a block range (useful for event processing)
  async getTransactionsByBlockRange(fromBlock: number, toBlock: number): Promise<Transaction[]> {
    const query = `
      SELECT * FROM transactions 
      WHERE block_number BETWEEN $1 AND $2 
      ORDER BY block_number ASC, timestamp ASC
    `;
    const result = await this.db.query(query, [fromBlock, toBlock]);
    return result.rows;
  }
}