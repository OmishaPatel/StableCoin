import { ethers } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { getDeploymentConfig, DeploymentResult } from "./config/deployment-config";

/**
 * Local deployment script for testing the complete stablecoin system
 * This deploys without proxy patterns for simpler local testing
 */
async function main() {
  console.log("🚀 Deploying Complete Stablecoin System Locally...");
  
  const network = await ethers.provider.getNetwork();
  const networkName = network.name;
  const [deployer] = await ethers.getSigners();
  
  console.log(`📡 Network: ${networkName} (Chain ID: ${network.chainId})`);
  console.log(`👤 Deployer: ${deployer.address}`);
  console.log(`💰 Balance: ${ethers.formatEther(await deployer.provider.getBalance(deployer.address))} ETH`);
  
  // Load deployment configuration
  const config = await getDeploymentConfig(networkName);
  
  let totalGasUsed = 0n;
  const deploymentResult: DeploymentResult = {
    network: networkName,
    timestamp: new Date().toISOString(),
    deployer: deployer.address,
    gasUsed: 0n,
    contracts: {},
    config,
    verification: {}
  };
  
  try {
    // Create deployments directory
    mkdirSync('deployments', { recursive: true });
    
    // 1. Deploy BaseAccessControl
    console.log("\n🔐 Step 1: Deploying Access Control System...");
    const AccessControlFactory = await ethers.getContractFactory("BaseAccessControl");
    const accessControl = await AccessControlFactory.deploy(config.adminAddress);
    await accessControl.waitForDeployment();
    
    const accessControlReceipt = await accessControl.deploymentTransaction()?.wait();
    const accessControlGas = accessControlReceipt?.gasUsed || 0n;
    totalGasUsed += accessControlGas;
    
    deploymentResult.contracts.BaseAccessControl = {
      address: await accessControl.getAddress(),
      transactionHash: accessControl.deploymentTransaction()?.hash || "",
      blockNumber: accessControlReceipt?.blockNumber || 0,
      gasUsed: accessControlGas
    };
    
    console.log(`✅ BaseAccessControl deployed to: ${await accessControl.getAddress()}`);
    
    // 2. Deploy StablecoinToken (direct deployment for local testing)
    console.log("\n🪙 Step 2: Deploying Stablecoin Token...");
    const StablecoinTokenFactory = await ethers.getContractFactory("StablecoinToken");
    const stablecoinToken = await StablecoinTokenFactory.deploy(
      config.tokenName,
      config.tokenSymbol,
      config.adminAddress
    );
    await stablecoinToken.waitForDeployment();
    
    const stablecoinReceipt = await stablecoinToken.deploymentTransaction()?.wait();
    const stablecoinGas = stablecoinReceipt?.gasUsed || 0n;
    totalGasUsed += stablecoinGas;
    
    deploymentResult.contracts.StablecoinToken = {
      address: await stablecoinToken.getAddress(),
      transactionHash: stablecoinToken.deploymentTransaction()?.hash || "",
      blockNumber: stablecoinReceipt?.blockNumber || 0,
      gasUsed: stablecoinGas
    };
    
    console.log(`✅ StablecoinToken deployed to: ${await stablecoinToken.getAddress()}`);
    
    // 3. Deploy MockV3Aggregator for local testing (instead of real Chainlink)
    console.log("\n📊 Step 3: Deploying Mock Price Oracle...");
    const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
    const mockAggregator = await MockV3AggregatorFactory.deploy(
      8, // decimals
      ethers.parseUnits("2000", 8) // $2000 initial price
    );
    await mockAggregator.waitForDeployment();
    
    const mockAggregatorReceipt = await mockAggregator.deploymentTransaction()?.wait();
    const mockAggregatorGas = mockAggregatorReceipt?.gasUsed || 0n;
    totalGasUsed += mockAggregatorGas;
    
    deploymentResult.contracts.MockV3Aggregator = {
      address: await mockAggregator.getAddress(),
      transactionHash: mockAggregator.deploymentTransaction()?.hash || "",
      blockNumber: mockAggregatorReceipt?.blockNumber || 0,
      gasUsed: mockAggregatorGas
    };
    
    console.log(`✅ MockV3Aggregator deployed to: ${await mockAggregator.getAddress()}`);
    
    // 4. Deploy PriceOracle
    console.log("\n📊 Step 4: Deploying Price Oracle...");
    const PriceOracleFactory = await ethers.getContractFactory("PriceOracle");
    const priceOracle = await PriceOracleFactory.deploy(
      await mockAggregator.getAddress(), // Use mock aggregator for local testing
      config.oracleHeartbeat,
      config.priceDeviationThreshold
    );
    await priceOracle.waitForDeployment();
    
    const priceOracleReceipt = await priceOracle.deploymentTransaction()?.wait();
    const priceOracleGas = priceOracleReceipt?.gasUsed || 0n;
    totalGasUsed += priceOracleGas;
    
    deploymentResult.contracts.PriceOracle = {
      address: await priceOracle.getAddress(),
      transactionHash: priceOracle.deploymentTransaction()?.hash || "",
      blockNumber: priceOracleReceipt?.blockNumber || 0,
      gasUsed: priceOracleGas
    };
    
    console.log(`✅ PriceOracle deployed to: ${await priceOracle.getAddress()}`);
    
    // 5. Deploy CollateralManager
    console.log("\n🏦 Step 5: Deploying Collateral Manager...");
    const CollateralManagerFactory = await ethers.getContractFactory("CollateralManager");
    const collateralManager = await CollateralManagerFactory.deploy(
      await priceOracle.getAddress(),
      await stablecoinToken.getAddress()
    );
    await collateralManager.waitForDeployment();
    
    const collateralManagerReceipt = await collateralManager.deploymentTransaction()?.wait();
    const collateralManagerGas = collateralManagerReceipt?.gasUsed || 0n;
    totalGasUsed += collateralManagerGas;
    
    deploymentResult.contracts.CollateralManager = {
      address: await collateralManager.getAddress(),
      transactionHash: collateralManager.deploymentTransaction()?.hash || "",
      blockNumber: collateralManagerReceipt?.blockNumber || 0,
      gasUsed: collateralManagerGas
    };
    
    console.log(`✅ CollateralManager deployed to: ${await collateralManager.getAddress()}`);
    
    // 6. Deploy LiquidationEngine
    console.log("\n⚡ Step 6: Deploying Liquidation Engine...");
    const LiquidationEngineFactory = await ethers.getContractFactory("LiquidationEngine");
    const liquidationEngine = await LiquidationEngineFactory.deploy(
      await collateralManager.getAddress(),
      await stablecoinToken.getAddress(),
      await priceOracle.getAddress(),
      config.adminAddress
    );
    await liquidationEngine.waitForDeployment();
    
    const liquidationEngineReceipt = await liquidationEngine.deploymentTransaction()?.wait();
    const liquidationEngineGas = liquidationEngineReceipt?.gasUsed || 0n;
    totalGasUsed += liquidationEngineGas;
    
    deploymentResult.contracts.LiquidationEngine = {
      address: await liquidationEngine.getAddress(),
      transactionHash: liquidationEngine.deploymentTransaction()?.hash || "",
      blockNumber: liquidationEngineReceipt?.blockNumber || 0,
      gasUsed: liquidationEngineGas
    };
    
    console.log(`✅ LiquidationEngine deployed to: ${await liquidationEngine.getAddress()}`);
    
    // 7. Configure System Permissions
    console.log("\n🔧 Step 7: Configuring System Permissions...");
    
    // Grant MINTER_ROLE to CollateralManager
    const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
    await stablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
    console.log(`✅ MINTER_ROLE granted to CollateralManager`);
    
    // Grant BURNER_ROLE to CollateralManager
    const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
    await stablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
    console.log(`✅ BURNER_ROLE granted to CollateralManager`);
    
    // Note: LiquidationEngine manages its own LIQUIDATOR_ROLE internally
    console.log(`✅ LiquidationEngine configured with internal role management`);
    
    // Grant PAUSER_ROLE to emergency address
    const PAUSER_ROLE = await stablecoinToken.PAUSER_ROLE();
    await stablecoinToken.grantRole(PAUSER_ROLE, config.emergencyAddress);
    console.log(`✅ PAUSER_ROLE granted to emergency address`);
    
    // 8. System Integration and Validation
    console.log("\n🔗 Step 8: System Integration and Validation...");
    
    // Validate system integration
    const currentPrice = await priceOracle.getLatestPrice();
    console.log(`📊 Current ETH/USD Price: $${ethers.formatUnits(currentPrice[0], 8)}`);
    
    const minRatio = await collateralManager.minCollateralizationRatio();
    console.log(`📋 Minimum Collateralization Ratio: ${ethers.formatEther(minRatio)}x`);
    
    const tokenName = await stablecoinToken.name();
    const tokenSymbol = await stablecoinToken.symbol();
    console.log(`🪙 Token: ${tokenName} (${tokenSymbol})`);
    
    // Calculate total gas used
    deploymentResult.gasUsed = totalGasUsed;
    
    // 9. Save Deployment Information
    console.log("\n💾 Step 9: Saving Deployment Information...");
    
    // Custom JSON serializer to handle BigInt values
    const jsonReplacer = (key: string, value: any) => {
      if (typeof value === 'bigint') {
        return value.toString();
      }
      return value;
    };
    
    const deploymentFile = `deployments/${networkName}-local-system-${Date.now()}.json`;
    writeFileSync(deploymentFile, JSON.stringify(deploymentResult, jsonReplacer, 2));
    
    // Also save latest deployment for easy access
    writeFileSync(
      `deployments/${networkName}-latest.json`,
      JSON.stringify(deploymentResult, jsonReplacer, 2)
    );
    
    console.log(`📄 Deployment info saved to: ${deploymentFile}`);
    
    // 10. Display Summary
    console.log("\n🎉 LOCAL DEPLOYMENT COMPLETED SUCCESSFULLY! 🎉");
    console.log("=" .repeat(60));
    console.log(`📡 Network: ${networkName}`);
    console.log(`⛽ Total Gas Used: ${deploymentResult.gasUsed.toLocaleString()}`);
    console.log("\n📋 Contract Addresses:");
    
    Object.entries(deploymentResult.contracts).forEach(([name, info]) => {
      console.log(`   ${name}: ${info.address}`);
    });
    
    console.log("\n🧪 Ready for Testing!");
    console.log("   Run: npx hardhat test --network localhost");
    console.log("   Or: npm run test:integration");
    
    return deploymentResult;
    
  } catch (error) {
    console.error("❌ Deployment failed:", error);
    throw error;
  }
}

// Execute deployment
if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("❌ Deployment script failed:", error);
      process.exit(1);
    });
}

export { main as deployLocalSystem };