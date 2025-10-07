import { Pool } from 'pg';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DatabaseConfig } from '../config/database';

async function runMigrations() {
  const db = DatabaseConfig.getInstance();
  
  try {
    console.log('🔄 Running database migrations...');
    
    // Create migrations table if it doesn't exist
    await db.query(`
      CREATE TABLE IF NOT EXISTS migrations (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL UNIQUE,
        executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    // List of migration files in order
    const migrationFiles = [
      '000_init_user.sql',
      '001_create_users_table.sql',
      '002_create_transactions_table.sql',
    ];
    
    for (const filename of migrationFiles) {
      // Check if migration has already been run
      const result = await db.query(
        'SELECT id FROM migrations WHERE filename = $1',
        [filename]
      );
      
      if (result.rows.length > 0) {
        console.log(`⏭️  Skipping ${filename} (already executed)`);
        continue;
      }
      
      // Read and execute migration
      const migrationPath = join(__dirname, filename);
      const migrationSQL = readFileSync(migrationPath, 'utf8');
      
      console.log(`🔄 Executing ${filename}...`);
      await db.query(migrationSQL);
      
      // Record migration as executed
      await db.query(
        'INSERT INTO migrations (filename) VALUES ($1)',
        [filename]
      );
      
      console.log(`✅ Completed ${filename}`);
    }
    
    console.log('✅ All migrations completed successfully');
    
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  } finally {
    await DatabaseConfig.close();
  }
}

// Run migrations if this file is executed directly
if (require.main === module) {
  runMigrations();
}

export { runMigrations };