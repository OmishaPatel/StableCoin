import { ethers } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";

async function main() {
  console.log("🚀 Starting Sepolia testnet deployment...");
  
  const [deployer] = await ethers.getSigners();
  console.log("📝 Deploying contracts with account:", deployer.address);
  
  const balance = await deployer.provider.getBalance(deployer.address);
  console.log("💰 Account balance:", ethers.formatEther(balance), "ETH");
  
  if (balance < ethers.parseEther("0.05")) {
    console.log("⚠️  Warning: Low balance. You might need more testnet ETH from faucets:");
    console.log("   - https://sepoliafaucet.com/");
    console.log("   - https://www.alchemy.com/faucets/ethereum-sepolia");
  }

  // Chainlink ETH/USD price feed on Sepolia
  const CHAINLINK_ETH_USD_SEPOLIA = "0x694AA1769357215DE4FAC081bf1f309aDC325306";
  
  // Configuration for testnet
  const config = {
    stablecoinName: "Sepolia USD",
    stablecoinSymbol: "SUSD",
    maxPriceAge: 3600, // 1 hour
    priceDeviationThreshold: 500, // 5%
    minCollateralizationRatio: 15000, // 150%
  };

  console.log("📊 Using Chainlink ETH/USD feed:", CHAINLINK_ETH_USD_SEPOLIA);

  // 1. Deploy StablecoinToken
  console.log("\n1️⃣ Deploying StablecoinToken...");
  const StablecoinToken = await ethers.getContractFactory("StablecoinToken");
  const stablecoinToken = await StablecoinToken.deploy(
    config.stablecoinName,
    config.stablecoinSymbol,
    deployer.address
  );
  await stablecoinToken.waitForDeployment();
  const stablecoinAddress = await stablecoinToken.getAddress();
  console.log("✅ StablecoinToken deployed to:", stablecoinAddress);

  // 2. Deploy PriceOracle with real Chainlink feed
  console.log("\n2️⃣ Deploying PriceOracle...");
  const PriceOracle = await ethers.getContractFactory("PriceOracle");
  const priceOracle = await PriceOracle.deploy(
    CHAINLINK_ETH_USD_SEPOLIA,
    config.maxPriceAge,
    config.priceDeviationThreshold
  );
  await priceOracle.waitForDeployment();
  const priceOracleAddress = await priceOracle.getAddress();
  console.log("✅ PriceOracle deployed to:", priceOracleAddress);

  // 3. Deploy CollateralManager
  console.log("\n3️⃣ Deploying CollateralManager...");
  const CollateralManager = await ethers.getContractFactory("CollateralManager");
  const collateralManager = await CollateralManager.deploy(
    priceOracleAddress,
    stablecoinAddress
  );
  await collateralManager.waitForDeployment();
  const collateralManagerAddress = await collateralManager.getAddress();
  console.log("✅ CollateralManager deployed to:", collateralManagerAddress);

  // 4. Deploy LiquidationEngine
  console.log("\n4️⃣ Deploying LiquidationEngine...");
  const LiquidationEngine = await ethers.getContractFactory("LiquidationEngine");
  const liquidationEngine = await LiquidationEngine.deploy(
    collateralManagerAddress,
    stablecoinAddress,
    priceOracleAddress,
    deployer.address
  );
  await liquidationEngine.waitForDeployment();
  const liquidationEngineAddress = await liquidationEngine.getAddress();
  console.log("✅ LiquidationEngine deployed to:", liquidationEngineAddress);

  // 5. Setup roles and permissions
  console.log("\n5️⃣ Setting up roles and permissions...");
  
  // Grant MINTER_ROLE to CollateralManager
  const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
  await stablecoinToken.grantRole(MINTER_ROLE, collateralManagerAddress);
  console.log("✅ Granted MINTER_ROLE to CollateralManager");

  // Grant BURNER_ROLE to CollateralManager and LiquidationEngine
  const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
  await stablecoinToken.grantRole(BURNER_ROLE, collateralManagerAddress);
  await stablecoinToken.grantRole(BURNER_ROLE, liquidationEngineAddress);
  console.log("✅ Granted BURNER_ROLE to CollateralManager and LiquidationEngine");

  // Grant LIQUIDATOR_ROLE to LiquidationEngine
  const LIQUIDATOR_ROLE = await collateralManager.LIQUIDATOR_ROLE();
  await collateralManager.grantRole(LIQUIDATOR_ROLE, liquidationEngineAddress);
  console.log("✅ Granted LIQUIDATOR_ROLE to LiquidationEngine");

  // 6. Test oracle connection
  console.log("\n6️⃣ Testing oracle connection...");
  try {
    const [price, timestamp] = await priceOracle.getLatestPrice();
    console.log("✅ Oracle working! ETH Price:", ethers.formatUnits(price, 8), "USD");
    console.log("📅 Last updated:", new Date(Number(timestamp) * 1000).toISOString());
  } catch (error) {
    console.log("❌ Oracle test failed:", error);
  }

  // 7. Save deployment addresses
  const deploymentBlock = await ethers.provider.getBlockNumber();
  const deploymentInfo = {
    network: "sepolia",
    chainId: 11155111,
    deploymentBlock,
    timestamp: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      stablecoinToken: stablecoinAddress,
      priceOracle: priceOracleAddress,
      collateralManager: collateralManagerAddress,
      liquidationEngine: liquidationEngineAddress,
    },
    oracles: {
      chainlinkEthUsd: CHAINLINK_ETH_USD_SEPOLIA,
    },
    configuration: config,
  };

  // Create deployments directory if it doesn't exist
  try {
    mkdirSync("deployments", { recursive: true });
  } catch (error) {
    // Directory might already exist
  }

  // Save to file
  writeFileSync(
    "deployments/sepolia-deployment.json",
    JSON.stringify(deploymentInfo, null, 2)
  );

  console.log("\n🎉 Deployment completed successfully!");
  console.log("📄 Deployment info saved to: deployments/sepolia-deployment.json");
  
  // Print backend .env updates
  console.log("\n📋 UPDATE YOUR backend/.env FILE WITH THESE VALUES:");
  console.log("=" .repeat(60));
  console.log(`STABLECOIN_TOKEN_ADDRESS=${stablecoinAddress}`);
  console.log(`COLLATERAL_MANAGER_ADDRESS=${collateralManagerAddress}`);
  console.log(`PRICE_ORACLE_ADDRESS=${priceOracleAddress}`);
  console.log(`LIQUIDATION_ENGINE_ADDRESS=${liquidationEngineAddress}`);
  console.log(`DEPLOYMENT_BLOCK=${deploymentBlock}`);
  console.log("=" .repeat(60));
  
  // Verification commands
  console.log("\n🔍 Etherscan verification commands:");
  console.log(`npx hardhat verify --network sepolia ${stablecoinAddress} "${config.stablecoinName}" "${config.stablecoinSymbol}" "${deployer.address}"`);
  console.log(`npx hardhat verify --network sepolia ${priceOracleAddress} "${CHAINLINK_ETH_USD_SEPOLIA}" ${config.maxPriceAge} ${config.priceDeviationThreshold}`);
  console.log(`npx hardhat verify --network sepolia ${collateralManagerAddress} "${priceOracleAddress}" "${stablecoinAddress}"`);
  console.log(`npx hardhat verify --network sepolia ${liquidationEngineAddress} "${collateralManagerAddress}" "${stablecoinAddress}" "${priceOracleAddress}" "${deployer.address}"`);

  console.log("\n🎯 Next steps:");
  console.log("1. Update backend/.env with the contract addresses above");
  console.log("2. Restart your local backend: cd backend && npm run dev");
  console.log("3. Test the system with real Chainlink prices!");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });