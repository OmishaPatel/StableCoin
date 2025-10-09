-- Database migrations for event monitoring
-- backend/migrations/003_event_monitoring.sql

-- System state tracking
CREATE TABLE IF NOT EXISTS system_state (
    id INTEGER PRIMARY KEY DEFAULT 1,
    last_processed_block BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT single_row CHECK (id = 1)
);

-- Enhanced system_events table
CREATE TABLE IF NOT EXISTS system_events (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(42) NOT NULL,
    event_name VARCHAR(50) NOT NULL,
    block_number BIGINT NOT NULL,
    transaction_hash VARCHAR(66) NOT NULL,
    log_index INTEGER NOT NULL,
    event_data JSONB NOT NULL,
    timestamp TIMESTAMP NOT NULL,
    processed BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Ensure uniqueness per transaction log
    UNIQUE(transaction_hash, log_index)
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_system_events_block_number ON system_events(block_number);
CREATE INDEX IF NOT EXISTS idx_system_events_contract_event ON system_events(contract_address, event_name);
CREATE INDEX IF NOT EXISTS idx_system_events_timestamp ON system_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_system_events_processed ON system_events(processed) WHERE NOT processed;

-- Enhanced transactions table
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gas_used BIGINT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gas_price DECIMAL(36,18);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

-- Index for transaction lookups
CREATE INDEX IF NOT EXISTS idx_transactions_user_type ON transactions(user_address, transaction_type);
CREATE INDEX IF NOT EXISTS idx_transactions_block_number ON transactions(block_number);
