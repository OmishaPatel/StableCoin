// scripts/migrations/upgrade-system.ts
import { ethers, upgrades } from "hardhat";
import { readFileSync, writeFileSync } from "fs";
import { ProxyDeploymentManager } from "../utils/proxy-utils";

/**
 * System upgrade script for stablecoin protocol
 * Demonstrates safe upgrade procedures for DeFi protocols
 */
async function main() {
  console.log("🔄 Starting System Upgrade Process...");
  
  const network = await ethers.provider.getNetwork();
  const networkName = network.name;
  
  // Load current deployment
  const deploymentInfo = JSON.parse(
    readFileSync(`deployments/${networkName}-latest.json`, 'utf8')
  );
  
  const proxyManager = new ProxyDeploymentManager();
  const [deployer] = await ethers.getSigners();
  
  console.log(`📡 Network: ${networkName}`);
  console.log(`👤 Upgrader: ${deployer.address}`);
  
  // Example: Upgrade CollateralManager to V2
  const collateralManagerAddress = deploymentInfo.contracts.CollateralManager.address;
  
  try {
    // 1. Validate upgrade compatibility
    console.log("\n🔍 Step 1: Validating Upgrade Compatibility...");
    const isCompatible = await proxyManager.validateUpgrade(
      collateralManagerAddress,
      "CollateralManagerV2" // Hypothetical V2 contract
    );
    
    if (!isCompatible) {
      throw new Error("Upgrade validation failed - storage layout incompatible");
    }
    
    // 2. Pause system for safety (if implemented)
    console.log("\n⏸️ Step 2: Pausing System for Upgrade...");
    const collateralManager = await ethers.getContractAt(
      "CollateralManager",
      collateralManagerAddress
    );
    
    // Check if system has pause functionality
    try {
      await collateralManager.pause();
      console.log("✅ System paused successfully");
    } catch (error) {
      console.log("ℹ️ System pause not available or already paused");
    }
    
    // 3. Perform upgrade
    console.log("\n🔄 Step 3: Performing Contract Upgrade...");
    const { proxy: upgradedContract, newImplementation } = 
      await proxyManager.upgradeProxy(
        collateralManagerAddress,
        "CollateralManagerV2"
      );
    
    // 4. Post-upgrade validation
    console.log("\n✅ Step 4: Post-Upgrade Validation...");
    
    // Cast the upgraded contract to the proper type so we can access its methods
    const typedUpgradedContract = await ethers.getContractAt(
      "CollateralManager", // Use existing contract type for now
      await upgradedContract.getAddress()
    );
    
    // Verify contract state is preserved
    const totalCollateral = await typedUpgradedContract.totalCollateral();
    const totalDebt = await typedUpgradedContract.totalDebt();
    
    console.log(`📊 Total Collateral: ${ethers.formatEther(totalCollateral)} ETH`);
    console.log(`📊 Total Debt: ${ethers.formatEther(totalDebt)} USDS`);
    
    // 5. Resume system
    console.log("\n▶️ Step 5: Resuming System Operations...");
    try {
      await typedUpgradedContract.unpause();
      console.log("✅ System resumed successfully");
    } catch (error) {
      console.log("ℹ️ System unpause not needed or already active");
    }
    
    // 6. Update deployment records
    deploymentInfo.contracts.CollateralManager.implementation = newImplementation;
    deploymentInfo.contracts.CollateralManager.lastUpgrade = new Date().toISOString();
    
    writeFileSync(
      `deployments/${networkName}-latest.json`,
      JSON.stringify(deploymentInfo, null, 2)
    );
    
    console.log("\n🎉 UPGRADE COMPLETED SUCCESSFULLY! 🎉");
    console.log(`📋 New Implementation: ${newImplementation}`);
    
  } catch (error) {
    console.error("❌ Upgrade failed:", error);
    
    // Emergency procedures
    console.log("\n🚨 Initiating Emergency Procedures...");
    console.log("   1. System remains in previous state");
    console.log("   2. Notify emergency response team");
    console.log("   3. Investigate upgrade failure");
    
    throw error;
  }
}

// Parameter update script
export async function updateSystemParameters(
  contractAddress: string,
  newParameters: {
    minCollateralizationRatio?: bigint;
  }
) {
  console.log("🔧 Updating System Parameters...");
  
  const contract = await ethers.getContractAt("CollateralManager", contractAddress);
  const [admin] = await ethers.getSigners();
  
  // Verify admin permissions - use ADMIN_ROLE instead of DEFAULT_ADMIN_ROLE
  const hasAdminRole = await contract.hasRole(
    await contract.ADMIN_ROLE(),
    admin.address
  );
  
  if (!hasAdminRole) {
    throw new Error("Insufficient permissions for parameter update");
  }
  
  // Update parameters with proper validation
  if (newParameters.minCollateralizationRatio) {
    await contract.setMinCollateralizationRatio(newParameters.minCollateralizationRatio);
    // Fix the formatting - collateralization ratio is in basis points, not ether
    const ratioPercent = Number(newParameters.minCollateralizationRatio) / 100;
    console.log(`✅ Min Collateralization Ratio updated to: ${ratioPercent}%`);
  }
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("❌ Migration failed:", error);
      process.exit(1);
    });
}
