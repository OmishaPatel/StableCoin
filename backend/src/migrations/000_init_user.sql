
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'stablecoin_user') THEN
        CREATE USER stablecoin_user WITH PASSWORD 'stablecoin_password';
    END IF;
END
$$;

-- Grant all privileges on database
GRANT ALL PRIVILEGES ON DATABASE stablecoin_db TO stablecoin_user;

-- Grant usage on schema
GRANT USAGE ON SCHEMA public TO stablecoin_user;
GRANT CREATE ON SCHEMA public TO stablecoin_user;

-- Grant all privileges on all tables in public schema
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO stablecoin_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO stablecoin_user;

-- Grant privileges on future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO stablecoin_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO stablecoin_user;