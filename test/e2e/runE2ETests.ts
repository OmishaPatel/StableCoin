// test/e2e/runE2ETests.ts
import { ethers } from "hardhat";
import { Pool } from "pg";
import axios from "axios";
import { readFileSync } from "fs";
import { E2ETestSuite, TestEnvironment } from "./E2ETestSuite";
import { createEventMonitor } from "../../backend/src/config/eventMonitor";
import { DatabaseService } from "../../backend/src/services/DatabaseService";

async function setupTestEnvironment(): Promise<TestEnvironment> {
  console.log("🔧 Setting up E2E test environment...");
  
  // Deploy contracts fresh for E2E testing
  console.log("🚀 Deploying contracts for E2E testing...");
  
  // Deploy contracts using the same logic as the deployment script
  const [deployerSigner] = await ethers.getSigners();
  
  // Deploy BaseAccessControl
  const BaseAccessControl = await ethers.getContractFactory("BaseAccessControl");
  const baseAccessControl = await BaseAccessControl.deploy(deployerSigner.address);
  await baseAccessControl.waitForDeployment();
  
  // Deploy StablecoinToken
  const StablecoinToken = await ethers.getContractFactory("StablecoinToken");
  const stablecoinToken = await StablecoinToken.deploy(
    "USD Stablecoin",
    "USDS",
    deployerSigner.address
  );
  await stablecoinToken.waitForDeployment();
  
  // Deploy MockV3Aggregator
  const MockV3Aggregator = await ethers.getContractFactory("MockV3Aggregator");
  const mockAggregator = await MockV3Aggregator.deploy(
    8, // decimals
    ethers.parseUnits("2000", 8) // initial price $2000
  );
  await mockAggregator.waitForDeployment();
  
  // Deploy PriceOracle
  const PriceOracle = await ethers.getContractFactory("PriceOracle");
  const priceOracle = await PriceOracle.deploy(
    await mockAggregator.getAddress(),
    3600, // heartbeat
    500 // deviation threshold
  );
  await priceOracle.waitForDeployment();
  
  // Deploy CollateralManager
  const CollateralManager = await ethers.getContractFactory("CollateralManager");
  const collateralManager = await CollateralManager.deploy(
    await priceOracle.getAddress(),
    await stablecoinToken.getAddress()
  );
  await collateralManager.waitForDeployment();
  
  // Deploy LiquidationEngine
  const LiquidationEngine = await ethers.getContractFactory("LiquidationEngine");
  const liquidationEngine = await LiquidationEngine.deploy(
    await collateralManager.getAddress(),
    await stablecoinToken.getAddress(),
    await priceOracle.getAddress(),
    deployerSigner.address
  );
  await liquidationEngine.waitForDeployment();
  
  // Configure permissions
  const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
  const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
  
  await stablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
  await stablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
  
  console.log("✅ Contracts deployed successfully");
  
  // Update environment variables for backend to use test contracts
  process.env.CHAINLINK_ETH_USD_ADDRESS = await mockAggregator.getAddress();
  process.env.CHAINLINK_BACKUP_ADDRESSES = await mockAggregator.getAddress();
  process.env.STABLECOIN_TOKEN_ADDRESS = await stablecoinToken.getAddress();
  process.env.COLLATERAL_MANAGER_ADDRESS = await collateralManager.getAddress();
  process.env.PRICE_ORACLE_ADDRESS = await priceOracle.getAddress();
  process.env.LIQUIDATION_ENGINE_ADDRESS = await liquidationEngine.getAddress();
  
  console.log(`🔧 Updated environment for E2E tests:`);
  console.log(`   MockAggregator: ${await mockAggregator.getAddress()}`);
  console.log(`   CollateralManager: ${await collateralManager.getAddress()}`);
  
  const contracts = {
    mockAggregator,
    stablecoinToken,
    priceOracle,
    collateralManager,
    liquidationEngine
  };
  
  // Get test accounts
  const [deployer, user1, user2, liquidator] = await ethers.getSigners();
  const accounts = { deployer, user1, user2, liquidator };
  
  // Setup database connection
  const database = new Pool({
    host: 'localhost',
    port: 5432,
    database: 'stablecoin_db',
    user: 'stablecoin_user',
    password: 'stablecoin_password'
  });
  
  // Test database connection
  await database.query('SELECT NOW()');
  console.log("✅ Database connected");
  
  // Setup API client
  const api = axios.create({
    baseURL: 'http://localhost:3000',
    timeout: 5000,
    validateStatus: () => true // Don't throw on 4xx/5xx for testing
  });
  
  // Test API connection
  try {
    const response = await api.get('/api/health');
    if (response.status === 200) {
      console.log("✅ Backend API connected");
    } else {
      console.log("⚠️ Backend API not responding - some tests will be skipped");
    }
  } catch (error) {
    console.log("⚠️ Backend API not available - some tests will be skipped");
  }
  
  // Initialize EventMonitor for E2E testing
  let eventMonitor;
  try {
    // Reset the system state to start from block 0 for clean testing
    await database.query('DELETE FROM system_state');
    await database.query('DELETE FROM system_events');
    await database.query('DELETE FROM transactions');
    await database.query('DELETE FROM users');
    console.log("🧹 Cleaned database for fresh EventMonitor start");

    // Create a simple logger for testing
    const logger = {
      info: (msg: string, ...args: any[]) => console.log(`[EventMonitor] ${msg}`, ...args),
      error: (msg: string, ...args: any[]) => console.error(`[EventMonitor] ${msg}`, ...args),
      warn: (msg: string, ...args: any[]) => console.warn(`[EventMonitor] ${msg}`, ...args),
      debug: (msg: string, ...args: any[]) => console.debug(`[EventMonitor] ${msg}`, ...args),
    };

    // Create EventMonitor with the same provider as the test
    const { EventMonitorService } = await import("../../backend/src/services/EventMonitorService");
    const { DatabaseService } = await import("../../backend/src/services/DatabaseService");
    
    // Use the same provider that Hardhat is using
    const testProvider = ethers.provider;
    
    const eventMonitorConfig = {
      rpcUrl: 'http://127.0.0.1:8545', // This will be ignored since we pass provider directly
      contracts: [
        {
          address: await collateralManager.getAddress(),
          abi: [
            "event CollateralDeposited(address indexed user, uint256 amount)",
            "event StablecoinMinted(address indexed user, uint256 amount)",
            "event StablecoinRedeemed(address indexed user, uint256 amount)",
            "event CollateralWithdrawn(address indexed user, uint256 amount)"
          ],
          startBlock: 0
        },
        {
          address: await liquidationEngine.getAddress(),
          abi: [
            "event PositionLiquidated(address indexed user, address indexed liquidator, uint256 collateralAmount, uint256 debtAmount, uint256 penalty)"
          ],
          startBlock: 0
        }
      ],
      batchSize: 10,
      confirmationBlocks: 0, // No confirmation blocks for testing
      maxRetries: 3
    };
    
    const dbService = new DatabaseService(database);
    eventMonitor = new EventMonitorService(eventMonitorConfig, dbService, logger as any);
    
    // Override the provider with the test provider
    (eventMonitor as any).provider = testProvider;

    // Start the event monitor
    await eventMonitor.start();
    console.log("🔍 Event monitoring started for E2E tests");
  } catch (error) {
    console.warn("⚠️ Event monitoring failed to start:", error);
  }

  console.log("✅ Test environment ready");
  
  return {
    contracts,
    accounts,
    database,
    api,
    eventMonitor,
  };
}

async function main() {
  console.log("🚀 Starting End-to-End Test Suite");
  
  try {
    const env = await setupTestEnvironment();
    const testSuite = new E2ETestSuite(env);
    
    await testSuite.runAllScenarios();
    
    // Cleanup
    if (env.eventMonitor) {
      await env.eventMonitor.stop();
      console.log("🔍 Event monitoring stopped");
    }
    await env.database.end();
    
  } catch (error) {
    console.error("❌ E2E tests failed:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

export { main as runE2ETests };
