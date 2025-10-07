
CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    tx_hash VARCHAR(66) UNIQUE NOT NULL, -- Transaction hash (0x + 64 hex chars)
    user_address VARCHAR(42) NOT NULL, -- User who initiated transaction
    transaction_type VARCHAR(20) NOT NULL, -- 'mint', 'redeem', 'deposit', 'withdraw', 'liquidate'
    amount DECIMAL(36,18) NOT NULL, -- Amount involved in transaction
    block_number BIGINT NOT NULL, -- Block number for ordering
    timestamp TIMESTAMP NOT NULL, -- Block timestamp
    gas_used BIGINT, -- Gas consumed by transaction
    gas_price DECIMAL(36,18), -- Gas price in wei
    status VARCHAR(10) DEFAULT 'pending', -- 'pending', 'confirmed', 'failed'
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for transaction queries
CREATE INDEX IF NOT EXISTS idx_transactions_user_address 
ON transactions(user_address);

CREATE INDEX IF NOT EXISTS idx_transactions_type 
ON transactions(transaction_type);

CREATE INDEX IF NOT EXISTS idx_transactions_block_number 
ON transactions(block_number);

CREATE INDEX IF NOT EXISTS idx_transactions_timestamp 
ON transactions(timestamp);

-- Foreign key constraint
ALTER TABLE transactions 
ADD CONSTRAINT fk_transactions_user_address 
FOREIGN KEY (user_address) REFERENCES users(address);
