
CREATE TABLE IF NOT EXISTS users (
    address VARCHAR(42) PRIMARY KEY, -- Ethereum address (0x + 40 hex chars)
    collateral_amount DECIMAL(36,18) NOT NULL DEFAULT 0, -- ETH amount with 18 decimals
    stablecoin_debt DECIMAL(36,18) NOT NULL DEFAULT 0, -- Stablecoin debt amount
    collateralization_ratio DECIMAL(10,4), -- Ratio as percentage (e.g., 150.00)
    last_update_timestamp TIMESTAMP, -- Last blockchain interaction
    is_active BOOLEAN DEFAULT true, -- Whether position is active
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_collateralization_ratio 
ON users(collateralization_ratio) WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_users_active 
ON users(is_active);

CREATE INDEX IF NOT EXISTS idx_users_last_update 
ON users(last_update_timestamp);
