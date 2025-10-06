// scripts/deploy-complete-system.ts
import { ethers } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { ProxyDeploymentManager } from "./utils/proxy-utils";
import { getDeploymentConfig, DeploymentResult } from "./config/deployment-config";

/**
 * Complete stablecoin system deployment with proxy pattern
 * This script demonstrates enterprise-grade DeFi deployment practices
 */
async function main() {
  console.log("🚀 Deploying Complete Stablecoin System with Upgradeable Contracts...");
  
  const network = await ethers.provider.getNetwork();
  const networkName = network.name;
  const [deployer] = await ethers.getSigners();
  
  console.log(`📡 Network: ${networkName} (Chain ID: ${network.chainId})`);
  console.log(`👤 Deployer: ${deployer.address}`);
  console.log(`💰 Balance: ${ethers.formatEther(await deployer.provider.getBalance(deployer.address))} ETH`);
  
  // Load deployment configuration
  const config = await getDeploymentConfig(networkName);
  const proxyManager = new ProxyDeploymentManager();
  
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
    
    // 1. Deploy BaseAccessControl (non-upgradeable for security)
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
    
    // 2. Deploy StablecoinToken with Transparent Proxy
    console.log("\n🪙 Step 2: Deploying Stablecoin Token (Upgradeable)...");
    const { proxy: stablecoinToken, implementation: stablecoinImpl } = 
      await proxyManager.deployTransparentProxy(
        "StablecoinToken",
        [], // No constructor args for proxy
        [config.tokenName, config.tokenSymbol, config.adminAddress] // Initializer args
      );
    
    deploymentResult.contracts.StablecoinToken = {
      address: await stablecoinToken.getAddress(),
      implementation: stablecoinImpl,
      transactionHash: stablecoinToken.deploymentTransaction()?.hash || "",
      blockNumber: (await stablecoinToken.deploymentTransaction()?.wait())?.blockNumber || 0,
      gasUsed: (await stablecoinToken.deploymentTransaction()?.wait())?.gasUsed || 0n
    };
    
    // 3. Deploy PriceOracle with UUPS Proxy (more gas efficient)
    console.log("\n📊 Step 3: Deploying Price Oracle (UUPS Upgradeable)...");
    const { proxy: priceOracle, implementation: oracleImpl } = 
      await proxyManager.deployUUPSProxy(
        "PriceOracle",
        [], // No constructor args
        [config.chainlinkEthUsdFeed, config.oracleHeartbeat, config.adminAddress] // Initializer
      );
    
    deploymentResult.contracts.PriceOracle = {
      address: await priceOracle.getAddress(),
      implementation: oracleImpl,
      transactionHash: priceOracle.deploymentTransaction()?.hash || "",
      blockNumber: (await priceOracle.deploymentTransaction()?.wait())?.blockNumber || 0,
      gasUsed: (await priceOracle.deploymentTransaction()?.wait())?.gasUsed || 0n
    };
    
    // 4. Deploy CollateralManager with Transparent Proxy
    console.log("\n🏦 Step 4: Deploying Collateral Manager (Upgradeable)...");
    const { proxy: collateralManager, implementation: collateralImpl } = 
      await proxyManager.deployTransparentProxy(
        "CollateralManager",
        [],
        [
          await stablecoinToken.getAddress(),
          await priceOracle.getAddress(),
          config.minCollateralizationRatio,
          config.maxDebtCeiling,
          config.adminAddress
        ]
      );
    
    deploymentResult.contracts.CollateralManager = {
      address: await collateralManager.getAddress(),
      implementation: collateralImpl,
      transactionHash: collateralManager.deploymentTransaction()?.hash || "",
      blockNumber: (await collateralManager.deploymentTransaction()?.wait())?.blockNumber || 0,
      gasUsed: (await collateralManager.deploymentTransaction()?.wait())?.gasUsed || 0n
    };
    
    // 5. Deploy LiquidationEngine with Transparent Proxy
    console.log("\n⚡ Step 5: Deploying Liquidation Engine (Upgradeable)...");
    const { proxy: liquidationEngine, implementation: liquidationImpl } = 
      await proxyManager.deployTransparentProxy(
        "LiquidationEngine",
        [],
        [
          await collateralManager.getAddress(),
          await stablecoinToken.getAddress(),
          await priceOracle.getAddress(),
          config.liquidationPenalty,
          config.adminAddress
        ]
      );
    
    deploymentResult.contracts.LiquidationEngine = {
      address: await liquidationEngine.getAddress(),
      implementation: liquidationImpl,
      transactionHash: liquidationEngine.deploymentTransaction()?.hash || "",
      blockNumber: (await liquidationEngine.deploymentTransaction()?.wait())?.blockNumber || 0,
      gasUsed: (await liquidationEngine.deploymentTransaction()?.wait())?.gasUsed || 0n
    };
    
    // 6. Configure System Permissions
    console.log("\n🔧 Step 6: Configuring System Permissions...");
    
    // Cast contracts to proper types for method access
    const typedAccessControl = await ethers.getContractAt(
      "BaseAccessControl",
      await accessControl.getAddress()
    );
    
    // Grant MINTER_ROLE to CollateralManager
    const MINTER_ROLE = await typedAccessControl.MINTER_ROLE();
    await typedAccessControl.grantRole(MINTER_ROLE, await collateralManager.getAddress());
    console.log(`✅ MINTER_ROLE granted to CollateralManager`);
    
    // Grant BURNER_ROLE to CollateralManager
    const BURNER_ROLE = await typedAccessControl.BURNER_ROLE();
    await typedAccessControl.grantRole(BURNER_ROLE, await collateralManager.getAddress());
    console.log(`✅ BURNER_ROLE granted to CollateralManager`);
    
    // Grant LIQUIDATOR_ROLE to LiquidationEngine
    const LIQUIDATOR_ROLE = await typedAccessControl.LIQUIDATOR_ROLE();
    await typedAccessControl.grantRole(LIQUIDATOR_ROLE, await liquidationEngine.getAddress());
    console.log(`✅ LIQUIDATOR_ROLE granted to LiquidationEngine`);
    
    // Grant PAUSER_ROLE to emergency address
    const PAUSER_ROLE = await typedAccessControl.PAUSER_ROLE();
    await typedAccessControl.grantRole(PAUSER_ROLE, config.emergencyAddress);
    console.log(`✅ PAUSER_ROLE granted to emergency address`);
    
    // 7. System Integration and Validation
    console.log("\n🔗 Step 7: System Integration and Validation...");
    
    // Cast more contracts to proper types
    const typedStablecoinToken = await ethers.getContractAt(
      "StablecoinToken",
      await stablecoinToken.getAddress()
    );
    const typedCollateralManager = await ethers.getContractAt(
      "CollateralManager",
      await collateralManager.getAddress()
    );
    const typedPriceOracle = await ethers.getContractAt(
      "PriceOracle",
      await priceOracle.getAddress()
    );
    
    // Set CollateralManager in StablecoinToken
    await typedStablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
    await typedStablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
    console.log(`✅ StablecoinToken permissions configured`);
    
    // Validate system integration
    const currentPrice = await typedPriceOracle.getLatestPrice();
    console.log(`📊 Current ETH/USD Price: $${ethers.formatUnits(currentPrice[0], 8)}`);
    
    const minRatio = await typedCollateralManager.minCollateralizationRatio();
    console.log(`📋 Minimum Collateralization Ratio: ${Number(minRatio) / 100}%`);
    
    // Calculate total gas used
    deploymentResult.gasUsed = totalGasUsed;
    
    // 8. Save Deployment Information
    console.log("\n💾 Step 8: Saving Deployment Information...");
    
    const deploymentFile = `deployments/${networkName}-complete-system-${Date.now()}.json`;
    writeFileSync(deploymentFile, JSON.stringify(deploymentResult, null, 2));
    
    // Also save latest deployment for easy access
    writeFileSync(
      `deployments/${networkName}-latest.json`,
      JSON.stringify(deploymentResult, null, 2)
    );
    
    console.log(`📄 Deployment info saved to: ${deploymentFile}`);
    
    // 9. Display Summary
    console.log("\n🎉 DEPLOYMENT COMPLETED SUCCESSFULLY! 🎉");
    console.log("=" .repeat(60));
    console.log(`📡 Network: ${networkName}`);
    console.log(`⛽ Total Gas Used: ${deploymentResult.gasUsed.toLocaleString()}`);
    console.log(`💰 Estimated Cost: ~${ethers.formatEther(deploymentResult.gasUsed * 20000000000n)} ETH`);
    console.log("\n📋 Contract Addresses:");
    
    Object.entries(deploymentResult.contracts).forEach(([name, info]) => {
      console.log(`   ${name}: ${info.address}`);
      if (info.implementation) {
        console.log(`   ${name} (Implementation): ${info.implementation}`);
      }
    });
    
    console.log("\n🔐 Next Steps:");
    console.log("   1. Verify contracts on Etherscan");
    console.log("   2. Run integration tests");
    console.log("   3. Set up monitoring and alerts");
    console.log("   4. Configure multisig for production");
    console.log("   5. Audit smart contracts before mainnet");
    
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

export { main as deployCompleteSystem };
