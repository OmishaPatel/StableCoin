import { Pool } from 'pg';


export interface User {
  address: string;
  collateralAmount: string;
  stablecoinDebt: string;
  collateralizationRatio: number | null;
  lastUpdateTimestamp: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export class UserModel {
  constructor(private db: Pool) {}

  // Create or update user position
  // This is called when processing blockchain events
  async upsertUser(userData: Partial<User>): Promise<User> {
    const query = `
      INSERT INTO users (
        address, collateral_amount, stablecoin_debt, 
        collateralization_ratio, last_update_timestamp, is_active
      ) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (address) 
      DO UPDATE SET
        collateral_amount = EXCLUDED.collateral_amount,
        stablecoin_debt = EXCLUDED.stablecoin_debt,
        collateralization_ratio = EXCLUDED.collateralization_ratio,
        last_update_timestamp = EXCLUDED.last_update_timestamp,
        is_active = EXCLUDED.is_active,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;

    const values = [
      userData.address,
      userData.collateralAmount || '0',
      userData.stablecoinDebt || '0',
      userData.collateralizationRatio,
      userData.lastUpdateTimestamp,
      userData.isActive ?? true
    ];

    const result = await this.db.query(query, values);
    return result.rows[0];
  }

  // Get user by address - frequently used for API queries
  async getUserByAddress(address: string): Promise<User | null> {
    const query = 'SELECT * FROM users WHERE address = $1';
    const result = await this.db.query(query, [address.toLowerCase()]);
    return result.rows[0] || null;
  }

  // Get users with low collateralization ratios for liquidation monitoring
  async getUsersAtRisk(minRatio: number): Promise<User[]> {
    const query = `
      SELECT * FROM users 
      WHERE collateralization_ratio < $1 
        AND collateralization_ratio IS NOT NULL 
        AND is_active = true
      ORDER BY collateralization_ratio ASC
    `;
    const result = await this.db.query(query, [minRatio]);
    return result.rows;
  }
}
