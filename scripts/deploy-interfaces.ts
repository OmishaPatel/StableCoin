import {ethers} from "hardhat"
import { writeFileSync } from "fs"


async function main() {
    console.log("🚀 Deploying Stablecoin System Core Contracts...");

    // Get deployer account
    const [deployer] = await ethers.getSigners()
    console.log("Deploying with account:", deployer.address);
    console.log("Account balance:", ethers.formatEther(await deployer.provider.getBalance(deployer.address)));

    // BaseAccessControl
    console.log("\n📋 Deploying BaseAccessControl...");
    const BaseAccessControl = await ethers.getContractFactory("BaseAccessControl");
    const accessControl = await BaseAccessControl.deploy(deployer.address);
    await accessControl.waitForDeployment();
    
    console.log("✅ BaseAccessControl deployed to:", await accessControl.getAddress());
    console.log("   - Admin role granted to:", deployer.address);

    // Check admin role
    const DEFAULT_ADMIN_ROLE = await accessControl.DEFAULT_ADMIN_ROLE();
    const hasAdminRole = await accessControl.hasRole(DEFAULT_ADMIN_ROLE, deployer.address);
    console.log("   - Admin role verification:", hasAdminRole ? "✅ Success" : "❌ Failed");

        // Save deployment addresses for future use
    const deploymentInfo = {
        network: await ethers.provider.getNetwork(),
        timestamp: new Date().toISOString(),
        deployer: deployer.address,
        contracts: {
            BaseAccessControl: {
                address: await accessControl.getAddress(),
                transactionHash: accessControl.deploymentTransaction()?.hash,
                blockNumber: accessControl.deploymentTransaction()?.blockNumber
            }
        },
        roles: {
            DEFAULT_ADMIN_ROLE: DEFAULT_ADMIN_ROLE,
            MINTER_ROLE: await accessControl.MINTER_ROLE(),
            BURNER_ROLE: await accessControl.BURNER_ROLE(),
            LIQUIDATOR_ROLE: await accessControl.LIQUIDATOR_ROLE(),
            ORACLE_UPDATER_ROLE: await accessControl.ORACLE_UPDATER_ROLE(),
            PAUSER_ROLE: await accessControl.PAUSER_ROLE()
        }
    };
        // Write deployment info to file
    writeFileSync(
        `deployments/${deploymentInfo.network.name}-core-contracts.json`,
        JSON.stringify(deploymentInfo, null, 2)
    );

    console.log("\n📄 Deployment information saved to deployments/ folder");
    console.log("🎉 Core contracts deployment completed successfully!");

    // Display role information for reference
    console.log("\n🔐 Role Information:");
    console.log("   DEFAULT_ADMIN_ROLE:", DEFAULT_ADMIN_ROLE);
    console.log("   MINTER_ROLE:", await accessControl.MINTER_ROLE());
    console.log("   BURNER_ROLE:", await accessControl.BURNER_ROLE());
    console.log("   LIQUIDATOR_ROLE:", await accessControl.LIQUIDATOR_ROLE());
    console.log("   ORACLE_UPDATER_ROLE:", await accessControl.ORACLE_UPDATER_ROLE());
    console.log("   PAUSER_ROLE:", await accessControl.PAUSER_ROLE());

}


main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error("❌ Deployment failed:", error);
        process.exit(1);
    });