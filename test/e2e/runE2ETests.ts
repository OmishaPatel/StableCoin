// test/e2e/runE2ETests.ts
import { ethers } from "hardhat";
import { Pool } from "pg";
import axios from "axios";
import { readFileSync } from "fs";
import { E2ETestSuite, TestEnvironment } from "./E2ETestSuite";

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
  
  console.log("✅ Test environment ready");
  
  return {
    contracts,
    accounts,
    database,
    api,
    // eventMonitor will be added when implemented
  };
}

async function main() {
  console.log("🚀 Starting End-to-End Test Suite");
  
  try {
    const env = await setupTestEnvironment();
    const testSuite = new E2ETestSuite(env);
    
    await testSuite.runAllScenarios();
    
    // Cleanup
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
