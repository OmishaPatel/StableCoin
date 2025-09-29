import { ethers } from "hardhat";
import { StablecoinToken } from "../typechain-types";

async function main() {
  console.log("Deploying StablecoinToken contract...");

  // Get the deployer account
  const [deployer] = await ethers.getSigners();
  console.log("Deploying with account:", deployer.address);
  console.log("Account balance:", ethers.formatEther(await deployer.provider.getBalance(deployer.address)), "ETH");

  // Contract parameters
  const TOKEN_NAME = "USD Stablecoin";
  const TOKEN_SYMBOL = "USDS";
  const ADMIN_ADDRESS = deployer.address; // In production, this should be a multisig

  // Deploy the contract
  const StablecoinTokenFactory = await ethers.getContractFactory("StablecoinToken");
  const stablecoinToken: StablecoinToken = await StablecoinTokenFactory.deploy(
    TOKEN_NAME,
    TOKEN_SYMBOL,
    ADMIN_ADDRESS
  );

  await stablecoinToken.waitForDeployment();

  const contractAddress = await stablecoinToken.getAddress();
  console.log("✅ StablecoinToken deployed to:", contractAddress);
  console.log("📋 Contract details:");
  console.log("   Name:", await stablecoinToken.name());
  console.log("   Symbol:", await stablecoinToken.symbol());
  console.log("   Decimals:", await stablecoinToken.decimals());
  console.log("   Total Supply:", ethers.formatEther(await stablecoinToken.totalSupply()));
  console.log("   Admin:", ADMIN_ADDRESS);

  // Verify roles
  const DEFAULT_ADMIN_ROLE = await stablecoinToken.DEFAULT_ADMIN_ROLE();
  const hasAdminRole = await stablecoinToken.hasRole(DEFAULT_ADMIN_ROLE, ADMIN_ADDRESS);
  console.log("   Admin role granted:", hasAdminRole);

  // Save deployment info for other scripts
  const deploymentInfo = {
    address: contractAddress,
    name: TOKEN_NAME,
    symbol: TOKEN_SYMBOL,
    admin: ADMIN_ADDRESS,
    deployedAt: new Date().toISOString(),
    network: (await ethers.provider.getNetwork()).name,
    blockNumber: await ethers.provider.getBlockNumber()
  };

  console.log("\n�e Deployment completed successfully!");
  console.log("💡 Next steps:");
  console.log("   1. Grant MINTER_ROLE to CollateralManager contract when deployed");
  console.log("   2. Grant BURNER_ROLE to CollateralManager contract when deployed");
  console.log("   3. Grant PAUSER_ROLE to emergency response address");
  console.log("   4. Consider transferring admin role to multisig for production");

  return deploymentInfo;
}

// Execute deployment
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:", error);
    process.exit(1);
  });