import { expect } from "chai";
import { ethers } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import {
  CollateralManager,
  StablecoinToken,
  PriceOracle,
  LiquidationEngine,
  MockV3Aggregator
} from "../typechain-types";

/**
 * System Integration Tests
 * Validates that all contracts work together as a cohesive stablecoin system
 */
describe("Stablecoin System Integration", function () {
  let collateralManager: CollateralManager;
  let stablecoinToken: StablecoinToken;
  let priceOracle: PriceOracle;
  let liquidationEngine: LiquidationEngine;
  let mockAggregator: MockV3Aggregator;
  
  let owner: HardhatEthersSigner;
  let user1: HardhatEthersSigner;
  let user2: HardhatEthersSigner;
  let liquidator: HardhatEthersSigner;
  
  const ETH_PRICE = ethers.parseUnits("2000", 8); // $2000 per ETH
  const MIN_COLLATERAL_RATIO = 15000; // 150%
  
  beforeEach(async function () {
    [owner, user1, user2, liquidator] = await ethers.getSigners();
    
    // Deploy mock price aggregator
    const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
    mockAggregator = await MockV3AggregatorFactory.deploy(8, ETH_PRICE);
    
    // Deploy price oracle
    const PriceOracleFactory = await ethers.getContractFactory("PriceOracle");
    priceOracle = await PriceOracleFactory.deploy(
      await mockAggregator.getAddress(),
      3600, // maxPriceAge
      500   // priceDeviationThreshold
    );
    
    // Deploy stablecoin token
    const StablecoinTokenFactory = await ethers.getContractFactory("StablecoinToken");
    stablecoinToken = await StablecoinTokenFactory.deploy(
      "USD Stablecoin", 
      "USDS", 
      owner.address
    );
    
    // Deploy collateral manager
    const CollateralManagerFactory = await ethers.getContractFactory("CollateralManager");
    collateralManager = await CollateralManagerFactory.deploy(
      await priceOracle.getAddress(),
      await stablecoinToken.getAddress()
    );
    
    // Deploy liquidation engine
    const LiquidationEngineFactory = await ethers.getContractFactory("LiquidationEngine");
    liquidationEngine = await LiquidationEngineFactory.deploy(
      await collateralManager.getAddress(),
      await stablecoinToken.getAddress(),
      await priceOracle.getAddress(),
      owner.address
    );
    
    // Set up contract permissions
    const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
    const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
    const LIQUIDATOR_ROLE = await collateralManager.LIQUIDATOR_ROLE();
    
    await stablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
    await stablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
    await stablecoinToken.grantRole(BURNER_ROLE, await liquidationEngine.getAddress());
    await collateralManager.grantRole(LIQUIDATOR_ROLE, await liquidationEngine.getAddress());
  });
  
  describe("End-to-End User Workflow", function () {
    it("should handle complete deposit -> mint -> redeem workflow", async function () {
      const depositAmount = ethers.parseEther("1"); // 1 ETH
      const mintAmount = ethers.parseEther("1000"); // $1000 stablecoins
      
      // Step 1: Deposit collateral
      await expect(
        collateralManager.connect(user1).depositCollateral({ value: depositAmount })
      )
        .to.emit(collateralManager, "CollateralDeposited")
        .withArgs(user1.address, depositAmount);
      
      // Verify collateral recorded
      const [collateralAmount] = await collateralManager.getUserPosition(user1.address);
      expect(collateralAmount).to.equal(depositAmount);
      
      // Step 2: Mint stablecoins
      await expect(
        collateralManager.connect(user1).mintStablecoin(mintAmount)
      )
        .to.emit(collateralManager, "StablecoinMinted")
        .withArgs(user1.address, mintAmount);
      
      // Verify stablecoin balance
      expect(await stablecoinToken.balanceOf(user1.address)).to.equal(mintAmount);
      
      // Verify collateralization ratio
      const ratio = await collateralManager.getCollateralizationRatio(user1.address);
      expect(ratio).to.be.gte(MIN_COLLATERAL_RATIO);
      
      // Step 3: Redeem stablecoins
      const initialEthBalance = await ethers.provider.getBalance(user1.address);
      
      await expect(
        collateralManager.connect(user1).redeemStablecoin(mintAmount)
      )
        .to.emit(collateralManager, "StablecoinRedeemed")
        .withArgs(user1.address, mintAmount);
      
      // Verify stablecoins burned
      expect(await stablecoinToken.balanceOf(user1.address)).to.equal(0);
      
      // Verify ETH returned (accounting for gas costs)
      const finalEthBalance = await ethers.provider.getBalance(user1.address);
      expect(finalEthBalance).to.be.gt(initialEthBalance);
    });
    
    it("should enforce collateralization requirements", async function () {
      const depositAmount = ethers.parseEther("1");
      const excessiveMintAmount = ethers.parseEther("1500"); // Too much
      
      await collateralManager.connect(user1).depositCollateral({ value: depositAmount });
      
      // Should reject over-minting
      await expect(
        collateralManager.connect(user1).mintStablecoin(excessiveMintAmount)
      ).to.be.revertedWithCustomError(
        collateralManager,
        "InsufficientCollateral"
      );
    });
  });
  
  describe("Emergency Pause Functionality", function () {
    it("should pause all system operations", async function () {
      // Pause the system
      await collateralManager.pause();
      
      // All operations should be blocked
      await expect(
        collateralManager.connect(user1).depositCollateral({ 
          value: ethers.parseEther("1") 
        })
      ).to.be.revertedWithCustomError(collateralManager, "EnforcedPause");
      
      // Token operations should also be blocked when paused
      const PAUSER_ROLE = await stablecoinToken.PAUSER_ROLE();
      await stablecoinToken.grantRole(PAUSER_ROLE, owner.address);
      await stablecoinToken.pause();
      
      // Try to transfer tokens (should fail)
      const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
      await stablecoinToken.grantRole(MINTER_ROLE, owner.address);
      
      await expect(
        stablecoinToken.mint(user1.address, ethers.parseEther("100"))
      ).to.be.revertedWithCustomError(stablecoinToken, "EnforcedPause");
    });
    
    it("should allow unpausing by admin", async function () {
      await collateralManager.pause();
      await collateralManager.unpause();
      
      // Operations should work again
      await expect(
        collateralManager.connect(user1).depositCollateral({ 
          value: ethers.parseEther("1") 
        })
      ).to.emit(collateralManager, "CollateralDeposited");
    });
  });
  
  describe("Cross-Contract Integration", function () {
    it("should integrate liquidation engine with collateral manager", async function () {
      // Setup liquidatable position
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1") 
      });
      
      const maxMintable = await collateralManager.getMaxMintableAmount(user1.address);
      await collateralManager.connect(user1).mintStablecoin(maxMintable);
      
      // Drop price to make position liquidatable
      const newPrice = ethers.parseUnits("1600", 8); // 20% drop
      await mockAggregator.updateAnswer(newPrice);
      
      // Verify position is liquidatable
      expect(await collateralManager.isLiquidatable(user1.address)).to.be.true;
      
      // Setup liquidator
      await collateralManager.connect(liquidator).depositCollateral({ 
        value: ethers.parseEther("2") 
      });
      await collateralManager.connect(liquidator).mintStablecoin(ethers.parseEther("2000"));
      await liquidationEngine.grantLiquidatorRole(liquidator.address);
      
      // Execute liquidation through liquidation engine
      const debtAmount = await collateralManager.getStablecoinDebt(user1.address);
      await expect(
        liquidationEngine.connect(liquidator).liquidate(user1.address, debtAmount / 2n)
      ).to.emit(liquidationEngine, "LiquidationExecuted");
    });
    
    it("should maintain system invariants across all operations", async function () {
      // Track system totals
      let totalCollateral = await collateralManager.totalCollateral();
      let totalDebt = await collateralManager.totalDebt();
      
      expect(totalCollateral).to.equal(0);
      expect(totalDebt).to.equal(0);
      
      // User 1 deposits and mints
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("2") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("2000"));
      
      totalCollateral = await collateralManager.totalCollateral();
      totalDebt = await collateralManager.totalDebt();
      
      expect(totalCollateral).to.equal(ethers.parseEther("2"));
      expect(totalDebt).to.equal(ethers.parseEther("2000"));
      
      // User 2 deposits and mints
      await collateralManager.connect(user2).depositCollateral({ 
        value: ethers.parseEther("1") 
      });
      await collateralManager.connect(user2).mintStablecoin(ethers.parseEther("1000"));
      
      totalCollateral = await collateralManager.totalCollateral();
      totalDebt = await collateralManager.totalDebt();
      
      expect(totalCollateral).to.equal(ethers.parseEther("3"));
      expect(totalDebt).to.equal(ethers.parseEther("3000"));
      
      // User 1 redeems partially
      await collateralManager.connect(user1).redeemStablecoin(ethers.parseEther("500"));
      
      totalCollateral = await collateralManager.totalCollateral();
      totalDebt = await collateralManager.totalDebt();
      
      expect(totalDebt).to.equal(ethers.parseEther("2500"));
      expect(totalCollateral).to.be.lt(ethers.parseEther("3")); // Some collateral returned
    });
  });
  
  describe("Oracle Integration", function () {
    it("should handle price updates correctly", async function () {
      // Setup position
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1") 
      });
      
      // Check initial max mintable at $2000/ETH
      const initialMaxMintable = await collateralManager.getMaxMintableAmount(user1.address);
      expect(initialMaxMintable).to.be.gt(0);
      
      // Update price to $1500/ETH
      const newPrice = ethers.parseUnits("1500", 8);
      await mockAggregator.updateAnswer(newPrice);
      
      // Check updated max mintable (should be lower)
      const updatedMaxMintable = await collateralManager.getMaxMintableAmount(user1.address);
      expect(updatedMaxMintable).to.be.lt(initialMaxMintable);
    });
    
    it("should reject stale oracle data", async function () {
      // Fast forward time to make oracle data stale
      await ethers.provider.send("evm_increaseTime", [7200]); // 2 hours
      await ethers.provider.send("evm_mine", []);
      
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1") 
      });
      
      await expect(
        collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"))
      ).to.be.revertedWithCustomError(collateralManager, "StaleOracleData");
    });
  });
  
  describe("System Parameter Management", function () {
    it("should allow admin to update minimum collateralization ratio", async function () {
      const newRatio = 16000; // 160%
      
      await collateralManager.setMinCollateralizationRatio(newRatio);
      
      expect(await collateralManager.minCollateralizationRatio()).to.equal(newRatio);
    });
    
    it("should reject invalid collateralization ratios", async function () {
      const tooLowRatio = 10000; // 100% (below minimum)
      const tooHighRatio = 35000; // 350% (above maximum)
      
      await expect(
        collateralManager.setMinCollateralizationRatio(tooLowRatio)
      ).to.be.revertedWith("Ratio too low");
      
      await expect(
        collateralManager.setMinCollateralizationRatio(tooHighRatio)
      ).to.be.revertedWith("Ratio too high");
    });
  });
});