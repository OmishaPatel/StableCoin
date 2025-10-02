
import { expect } from "chai";
import { ethers } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { 
  CollateralManager, 
  StablecoinToken, 
  PriceOracle, 
  MockV3Aggregator 
} from "../typechain-types";

describe("CollateralManager", function () {
  let collateralManager: CollateralManager;
  let stablecoinToken: StablecoinToken;
  let priceOracle: PriceOracle;
  let mockAggregator: MockV3Aggregator;
  let owner: HardhatEthersSigner;
  let user1: HardhatEthersSigner;
  let user2: HardhatEthersSigner;
  let liquidator: HardhatEthersSigner;

  const INITIAL_ETH_PRICE = ethers.parseUnits("2000", 8); // $2000 with 8 decimals


  beforeEach(async function () {
    [owner, user1, user2, liquidator] = await ethers.getSigners();

    // Deploy mock price aggregator
    const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
    mockAggregator = await MockV3AggregatorFactory.deploy(8, INITIAL_ETH_PRICE);

    // Deploy price oracle
    const PriceOracleFactory = await ethers.getContractFactory("PriceOracle");
    priceOracle = await PriceOracleFactory.deploy(
      await mockAggregator.getAddress(),
      3600, // maxPriceAge
      500   // priceDeviationThreshold
    );

    // Deploy stablecoin token
    const StablecoinTokenFactory = await ethers.getContractFactory("StablecoinToken");
    stablecoinToken = await StablecoinTokenFactory.deploy("USD Stablecoin", "USDS", owner.address);

    // Deploy collateral manager
    const CollateralManagerFactory = await ethers.getContractFactory("CollateralManager");
    collateralManager = await CollateralManagerFactory.deploy(
      await priceOracle.getAddress(),
      await stablecoinToken.getAddress()
    );

    // Grant necessary roles
    const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
    const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
    await stablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
    await stablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
  });

  describe("Collateral Deposit", function () {
    it("should allow users to deposit ETH collateral", async function () {
      const depositAmount = ethers.parseEther("1.0");

      await expect(
        collateralManager.connect(user1).depositCollateral({ value: depositAmount })
      )
        .to.emit(collateralManager, "CollateralDeposited")
        .withArgs(user1.address, depositAmount);

      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(depositAmount);
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(0);
    });

    it("should reject zero ETH deposits", async function () {
      await expect(
        collateralManager.connect(user1).depositCollateral({ value: 0 })
      ).to.be.revertedWithCustomError(collateralManager, "InvalidAmount");
    });
  });

  describe("Stablecoin Minting", function () {
    beforeEach(async function () {
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1.0") 
      });
    });

    it("should allow minting within collateral limits", async function () {
      const mintAmount = ethers.parseEther("1000");
      
      await expect(
        collateralManager.connect(user1).mintStablecoin(mintAmount)
      )
        .to.emit(collateralManager, "StablecoinMinted")
        .withArgs(user1.address, mintAmount);

      expect(await stablecoinToken.balanceOf(user1.address)).to.equal(mintAmount);
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(mintAmount);
    });

    it("should calculate correct collateralization ratio", async function () {
      const mintAmount = ethers.parseEther("1000");
      await collateralManager.connect(user1).mintStablecoin(mintAmount);

      const ratio = await collateralManager.getCollateralizationRatio(user1.address);
      expect(ratio).to.equal(20000); // 200% ratio
    });
  });

  describe("Stablecoin Redemption", function () {
    beforeEach(async function () {
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1.0") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"));
    });

    it("should allow redemption of stablecoins for ETH", async function () {
      const redeemAmount = ethers.parseEther("500");
      
      await expect(
        collateralManager.connect(user1).redeemStablecoin(redeemAmount)
      )
        .to.emit(collateralManager, "StablecoinRedeemed")
        .withArgs(user1.address, redeemAmount);

      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(
        ethers.parseEther("500")
      );
    });

    it("should reject redemption without debt", async function () {
      await expect(
        collateralManager.connect(user2).redeemStablecoin(ethers.parseEther("100"))
      ).to.be.revertedWithCustomError(collateralManager, "NoDebtToRedeem");
    });
  });

  describe("Collateral Withdrawal", function () {
    beforeEach(async function () {
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("2.0") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"));
    });

    it("should allow withdrawal of excess collateral", async function () {
      const withdrawAmount = ethers.parseEther("0.5");
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(withdrawAmount)
      )
        .to.emit(collateralManager, "CollateralWithdrawn")
        .withArgs(user1.address, withdrawAmount);

      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(
        ethers.parseEther("1.5")
      );
    });

    it("should reject withdrawal that would break collateralization", async function () {
      const withdrawAmount = ethers.parseEther("1.5"); // Would leave insufficient collateral
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(withdrawAmount)
      ).to.be.revertedWithCustomError(collateralManager, "BelowMinimumCollateralization");
    });
  });

  describe("Liquidation", function () {
    beforeEach(async function () {
      // User1 deposits and mints at 200% ratio
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("1.0") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"));
      
      // Liquidator gets some stablecoins to perform liquidation
      await collateralManager.connect(liquidator).depositCollateral({ 
        value: ethers.parseEther("1.0") 
      });
      await collateralManager.connect(liquidator).mintStablecoin(ethers.parseEther("1000"));
    });

    it("should liquidate under-collateralized position", async function () {
      // Drop ETH price to make position under-collateralized
      const newPrice = ethers.parseUnits("1400", 8); // $1400 - makes ratio ~140%
      await mockAggregator.updateAnswer(newPrice);

      await expect(
        collateralManager.connect(liquidator).liquidate(user1.address)
      )
        .to.emit(collateralManager, "PositionLiquidated")
        .withArgs(user1.address, liquidator.address, ethers.parseEther("1.0"), ethers.parseEther("1000"));

      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(0);
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(0);
    });

    it("should reject liquidation of healthy position", async function () {
      await expect(
        collateralManager.connect(liquidator).liquidate(user1.address)
      ).to.be.revertedWithCustomError(collateralManager, "PositionHealthy");
    });
  });
});
