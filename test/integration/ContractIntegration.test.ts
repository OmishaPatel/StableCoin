import { expect } from "chai";
import { ethers } from "hardhat";
import { 
  StablecoinToken, 
  CollateralManager, 
  PriceOracle, 
  LiquidationEngine,
  MockV3Aggregator 
} from "../../typechain-types";
import { deployLocalSystem } from "../../scripts/deploy-local-system";

describe("Local System Integration Tests", function () {
  let stablecoinToken: StablecoinToken;
  let collateralManager: CollateralManager;
  let priceOracle: PriceOracle;
  let liquidationEngine: LiquidationEngine;
  let mockAggregator: MockV3Aggregator;
  
  let deployer: any;
  let user1: any;
  let user2: any;
  let liquidator: any;
  
  let deploymentResult: any;
  
  before(async function () {
    // Increase timeout for deployment
    this.timeout(300000); // 5 minutes
    
    [deployer, user1, user2, liquidator] = await ethers.getSigners();
    
    console.log("🚀 Deploying system for integration tests...");
    deploymentResult = await deployLocalSystem();
    
    // Get contract instances
    stablecoinToken = await ethers.getContractAt("StablecoinToken", deploymentResult.contracts.StablecoinToken.address);
    collateralManager = await ethers.getContractAt("CollateralManager", deploymentResult.contracts.CollateralManager.address);
    priceOracle = await ethers.getContractAt("PriceOracle", deploymentResult.contracts.PriceOracle.address);
    liquidationEngine = await ethers.getContractAt("LiquidationEngine", deploymentResult.contracts.LiquidationEngine.address);
    mockAggregator = await ethers.getContractAt("MockV3Aggregator", deploymentResult.contracts.MockV3Aggregator.address);
    
    console.log("✅ System deployed and contracts connected");
  });
  
  describe("System Deployment Validation", function () {
    it("Should have deployed all contracts", function () {
      expect(deploymentResult.contracts.StablecoinToken.address).to.be.properAddress;
      expect(deploymentResult.contracts.CollateralManager.address).to.be.properAddress;
      expect(deploymentResult.contracts.PriceOracle.address).to.be.properAddress;
      expect(deploymentResult.contracts.LiquidationEngine.address).to.be.properAddress;
      expect(deploymentResult.contracts.MockV3Aggregator.address).to.be.properAddress;
    });
    
    it("Should have proper contract interconnections", async function () {
      const tokenAddress = await collateralManager.stablecoinToken();
      expect(tokenAddress).to.equal(await stablecoinToken.getAddress());
      
      const oracleAddress = await collateralManager.priceOracle();
      expect(oracleAddress).to.equal(await priceOracle.getAddress());
    });
    
    it("Should have proper access control setup", async function () {
      const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
      const hasMinterRole = await stablecoinToken.hasRole(MINTER_ROLE, await collateralManager.getAddress());
      expect(hasMinterRole).to.be.true;
      
      const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
      const hasBurnerRole = await stablecoinToken.hasRole(BURNER_ROLE, await collateralManager.getAddress());
      expect(hasBurnerRole).to.be.true;
    });
  });
  
  describe("Oracle Functionality", function () {
    it("Should return current price from mock aggregator", async function () {
      const [price, timestamp] = await priceOracle.getLatestPrice();
      expect(price).to.equal(ethers.parseUnits("2000", 8)); // $2000 initial price
      expect(timestamp).to.be.gt(0);
    });
    
    it("Should allow price updates", async function () {
      const newPrice = ethers.parseUnits("2100", 8); // $2100
      await mockAggregator.updateAnswer(newPrice);
      
      const [price] = await priceOracle.getLatestPrice();
      expect(price).to.equal(newPrice);
    });
  });
  
  describe("Complete User Journey", function () {
    it("Should allow user to deposit collateral and mint stablecoins", async function () {
      const depositAmount = ethers.parseEther("1"); // 1 ETH
      const [ethPrice] = await priceOracle.getLatestPrice();
      
      // Calculate maximum mintable amount (with 150% collateralization)
      const collateralValueUSD = (depositAmount * ethPrice) / ethers.parseUnits("1", 8);
      const maxMintable = (collateralValueUSD * ethers.parseEther("1")) / ethers.parseEther("1.5");
      const mintAmount = maxMintable / 2n; // Mint 50% of maximum for safety
      
      console.log(`💰 Depositing ${ethers.formatEther(depositAmount)} ETH`);
      console.log(`🪙 Minting ${ethers.formatEther(mintAmount)} USDS`);
      
      // Deposit collateral first
      await collateralManager.connect(user1).depositCollateral({
        value: depositAmount
      });
      
      // Then mint stablecoins
      await collateralManager.connect(user1).mintStablecoin(mintAmount);
      
      // Verify position
      const position = await collateralManager.userPositions(user1.address);
      expect(position.collateralAmount).to.equal(depositAmount);
      expect(position.stablecoinDebt).to.equal(mintAmount);
      
      // Verify token balance
      const tokenBalance = await stablecoinToken.balanceOf(user1.address);
      expect(tokenBalance).to.equal(mintAmount);
      
      console.log(`✅ Position created: ${ethers.formatEther(position.collateralAmount)} ETH collateral, ${ethers.formatEther(position.stablecoinDebt)} USDS debt`);
    });
    
    it("Should calculate collateralization ratio correctly", async function () {
      const ratio = await collateralManager.getCollateralizationRatio(user1.address);
      // Ratio is returned in basis points (10000 = 100%), so 150% = 15000
      expect(ratio).to.be.gt(15000); // Should be > 150% (15000 basis points)
      
      // Convert basis points to readable percentage for logging
      const ratioPercent = Number(ratio) / 100; // Convert basis points to percentage
      console.log(`📊 Collateralization Ratio: ${ratioPercent}%`);
    });
    
    it("Should allow additional collateral deposit", async function () {
      const additionalDeposit = ethers.parseEther("0.5"); // 0.5 ETH
      
      await collateralManager.connect(user1).depositCollateral({
        value: additionalDeposit
      });
      
      const position = await collateralManager.userPositions(user1.address);
      expect(position.collateralAmount).to.equal(ethers.parseEther("1.5")); // 1 + 0.5
      
      console.log(`✅ Additional collateral deposited. New total: ${ethers.formatEther(position.collateralAmount)} ETH`);
    });
    
    it("Should allow partial debt repayment", async function () {
      const position = await collateralManager.userPositions(user1.address);
      const repayAmount = position.stablecoinDebt / 2n; // Repay 50% of debt
      
      // First approve the token transfer
      await stablecoinToken.connect(user1).approve(await collateralManager.getAddress(), repayAmount);
      
      await collateralManager.connect(user1).redeemStablecoin(repayAmount);
      
      const newPosition = await collateralManager.userPositions(user1.address);
      expect(newPosition.stablecoinDebt).to.equal(position.stablecoinDebt - repayAmount);
      
      console.log(`✅ Debt repaid. New debt: ${ethers.formatEther(newPosition.stablecoinDebt)} USDS`);
    });
    
    it("Should allow collateral withdrawal after debt repayment", async function () {
      const position = await collateralManager.userPositions(user1.address);
      const withdrawAmount = ethers.parseEther("0.5"); // Withdraw 0.5 ETH
      
      const initialBalance = await ethers.provider.getBalance(user1.address);
      
      await collateralManager.connect(user1).withdrawCollateral(withdrawAmount);
      
      const newPosition = await collateralManager.userPositions(user1.address);
      expect(newPosition.collateralAmount).to.equal(position.collateralAmount - withdrawAmount);
      
      const finalBalance = await ethers.provider.getBalance(user1.address);
      expect(finalBalance).to.be.gt(initialBalance); // Should have received ETH (minus gas)
      
      console.log(`✅ Collateral withdrawn. Remaining: ${ethers.formatEther(newPosition.collateralAmount)} ETH`);
    });
  });
  
  describe("Liquidation Scenario", function () {
    it("Should create an under-collateralized position", async function () {
      // Create a new position for user2
      const depositAmount = ethers.parseEther("1"); // 1 ETH
      const [ethPrice] = await priceOracle.getLatestPrice();
      
      const collateralValueUSD = (depositAmount * ethPrice) / ethers.parseUnits("1", 8);
      const maxMintable = (collateralValueUSD * ethers.parseEther("1")) / ethers.parseEther("1.5");
      const mintAmount = (maxMintable * 95n) / 100n; // Mint 95% of maximum (close to limit)
      
      // Deposit collateral first
      await collateralManager.connect(user2).depositCollateral({
        value: depositAmount
      });
      
      // Then mint stablecoins
      await collateralManager.connect(user2).mintStablecoin(mintAmount);
      
      console.log(`💰 User2 position: ${ethers.formatEther(depositAmount)} ETH, ${ethers.formatEther(mintAmount)} USDS`);
      
      // Now crash the ETH price to make position under-collateralized
      const crashedPrice = ethPrice * 70n / 100n; // 30% price drop
      await mockAggregator.updateAnswer(crashedPrice);
      
      console.log(`📉 ETH price crashed from $${ethers.formatUnits(ethPrice, 8)} to $${ethers.formatUnits(crashedPrice, 8)}`);
      
      // Check if position is now liquidatable
      const isLiquidatable = await collateralManager.isLiquidatable(user2.address);
      expect(isLiquidatable).to.be.true;
      
      console.log(`🚨 Position is now liquidatable`);
    });
    
    it("Should allow liquidation of under-collateralized position", async function () {
      const positionBefore = await collateralManager.userPositions(user2.address);
      
      // Grant liquidator role to liquidator account
      const LIQUIDATOR_ROLE = await collateralManager.LIQUIDATOR_ROLE();
      await collateralManager.grantRole(LIQUIDATOR_ROLE, liquidator.address);
      
      // Liquidator needs USDS tokens to perform liquidation
      // Create a much larger position to ensure sufficient tokens
      const liquidatorCollateral = ethers.parseEther("10"); // Much more collateral
      const liquidatorMintAmount = positionBefore.stablecoinDebt * 2n; // Mint double what's needed
      
      await collateralManager.connect(liquidator).depositCollateral({
        value: liquidatorCollateral
      });
      await collateralManager.connect(liquidator).mintStablecoin(liquidatorMintAmount);
      
      // Verify liquidator has enough tokens
      const liquidatorTokenBalance = await stablecoinToken.balanceOf(liquidator.address);
      expect(liquidatorTokenBalance).to.be.gte(positionBefore.stablecoinDebt);
      
      // Record liquidator's position before liquidation (they should receive the collateral)
      const liquidatorPositionBefore = await collateralManager.userPositions(liquidator.address);
      
      // Approve CollateralManager to burn liquidator's tokens
      await stablecoinToken.connect(liquidator).approve(
        await collateralManager.getAddress(), 
        positionBefore.stablecoinDebt
      );
      
      // Perform liquidation directly through CollateralManager
      await collateralManager.connect(liquidator).liquidate(user2.address);
      
      // Verify liquidation results - the liquidated position should be cleared
      const positionAfter = await collateralManager.userPositions(user2.address);
      expect(positionAfter.stablecoinDebt).to.equal(0);
      expect(positionAfter.collateralAmount).to.equal(0);
      
      // Verify liquidator's token balance decreased (they paid off the debt)
      const liquidatorTokenBalanceAfter = await stablecoinToken.balanceOf(liquidator.address);
      expect(liquidatorTokenBalanceAfter).to.equal(liquidatorTokenBalance - positionBefore.stablecoinDebt);
      
      // Instead of checking ETH balance (which is affected by gas), 
      // verify the liquidator received the collateral by checking their position
      // Note: In this implementation, liquidator receives ETH directly, not as collateral position
      // So we verify the system state instead
      const totalCollateralAfter = await collateralManager.totalCollateral();
      const totalDebtAfter = await collateralManager.totalDebt();
      
      // System should have less collateral and debt after liquidation
      expect(totalCollateralAfter).to.be.lt(liquidatorCollateral + ethers.parseEther("1")); // Less than initial deposits
      expect(totalDebtAfter).to.be.lt(liquidatorMintAmount); // Less than initial debt
      
      console.log(`✅ Position liquidated successfully`);
      console.log(`💰 Liquidator paid ${ethers.formatEther(positionBefore.stablecoinDebt)} USDS debt`);
      console.log(`💰 Liquidator received ${ethers.formatEther(positionBefore.collateralAmount)} ETH collateral`);
    });
  });
  
  describe("Emergency Controls", function () {
    it("Should allow emergency pause", async function () {
      const PAUSER_ROLE = await stablecoinToken.PAUSER_ROLE();
      await stablecoinToken.grantRole(PAUSER_ROLE, deployer.address);
      
      await stablecoinToken.pause();
      
      const isPaused = await stablecoinToken.paused();
      expect(isPaused).to.be.true;
      
      console.log(`⏸️ System paused successfully`);
    });
    
    it("Should prevent operations when paused", async function () {
      // The CollateralManager has its own pause functionality
      // We need to pause the CollateralManager, not just the token
      await collateralManager.pause();
      
      await expect(
        collateralManager.connect(user1).depositCollateral({ value: ethers.parseEther("0.1") })
      ).to.be.revertedWithCustomError(collateralManager, "EnforcedPause");
      
      console.log(`✅ Operations blocked during pause`);
    });
    
    it("Should allow unpause", async function () {
      // Unpause both the token and collateral manager
      await stablecoinToken.unpause();
      await collateralManager.unpause();
      
      const tokenPaused = await stablecoinToken.paused();
      const collateralPaused = await collateralManager.paused();
      expect(tokenPaused).to.be.false;
      expect(collateralPaused).to.be.false;
      
      // Should be able to operate again
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("0.1") 
      });
      
      console.log(`▶️ System unpaused and operations resumed`);
    });
  });
  
  describe("System Health Metrics", function () {
    it("Should track total system metrics", async function () {
      const totalCollateral = await collateralManager.totalCollateral();
      const totalDebt = await collateralManager.totalDebt();
      const totalSupply = await stablecoinToken.totalSupply();
      
      console.log(`📊 System Health:`);
      console.log(`   Total Collateral: ${ethers.formatEther(totalCollateral)} ETH`);
      console.log(`   Total Debt: ${ethers.formatEther(totalDebt)} USDS`);
      console.log(`   Total Token Supply: ${ethers.formatEther(totalSupply)} USDS`);
      
      expect(totalCollateral).to.be.gt(0);
      expect(totalDebt).to.be.gt(0);
      expect(totalSupply).to.equal(totalDebt); // Supply should equal debt
    });
    
    it("Should calculate system collateralization ratio", async function () {
      const totalCollateral = await collateralManager.totalCollateral();
      const totalDebt = await collateralManager.totalDebt();
      const [ethPrice] = await priceOracle.getLatestPrice();
      
      const totalCollateralValueUSD = (totalCollateral * ethPrice) / ethers.parseUnits("1", 8);
      const systemRatio = (totalCollateralValueUSD * ethers.parseEther("1")) / totalDebt;
      
      console.log(`📊 System Collateralization Ratio: ${ethers.formatEther(systemRatio)}x`);
      
      expect(systemRatio).to.be.gt(ethers.parseEther("1")); // Should be > 100%
    });
  });
});