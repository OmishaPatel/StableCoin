import { ethers } from "hardhat";
import { readFileSync } from "fs";

/**
 * Script to set up initial roles for the stablecoin system
 * This demonstrates role management in DeFi protocols
 */
async function main() {
    console.log("🔐 Setting up roles for Stablecoin System...");

    // Load deployment information
    const network = await ethers.provider.getNetwork();
    const deploymentInfo = JSON.parse(
        readFileSync(`deployments/${network.name}-core-contracts.json`, 'utf8')
    );

    // Get contract instance
    const accessControl = await ethers.getContractAt(
        "BaseAccessControl",
        deploymentInfo.contracts.BaseAccessControl.address
    );

    // Get signers (in production, these would be different addresses)
    const [admin, minter, liquidator] = await ethers.getSigners();

    console.log("Admin address:", admin.address);
    console.log("Minter address:", minter.address);
    console.log("Liquidator address:", liquidator.address);

    // Grant roles (in production, minter would be CollateralManager contract)
    console.log("\n📝 Granting roles...");
    
    // Grant MINTER_ROLE to minter address (will be CollateralManager)
    await accessControl.grantRole(deploymentInfo.roles.MINTER_ROLE, minter.address);
    console.log("✅ MINTER_ROLE granted to:", minter.address);

    // Grant LIQUIDATOR_ROLE to liquidator address
    await accessControl.grantRole(deploymentInfo.roles.LIQUIDATOR_ROLE, liquidator.address);
    console.log("✅ LIQUIDATOR_ROLE granted to:", liquidator.address);

    // Verify role assignments
    console.log("\n🔍 Verifying role assignments...");
    const hasMinterRole = await accessControl.hasRole(deploymentInfo.roles.MINTER_ROLE, minter.address);
    const hasLiquidatorRole = await accessControl.hasRole(deploymentInfo.roles.LIQUIDATOR_ROLE, liquidator.address);

    console.log("Minter role verification:", hasMinterRole ? "✅ Success" : "❌ Failed");
    console.log("Liquidator role verification:", hasLiquidatorRole ? "✅ Success" : "❌ Failed");

    console.log("\n🎉 Role setup completed successfully!");
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error("❌ Role setup failed:", error);
        process.exit(1);
    });
