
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
      const initialETHBalance = await ethers.provider.getBalance(user1.address);
      
      const tx = await collateralManager.connect(user1).redeemStablecoin(redeemAmount);
      const receipt = await tx.wait();
      const gasUsed = receipt!.gasUsed * receipt!.gasPrice;
      
      await expect(tx)
        .to.emit(collateralManager, "StablecoinRedeemed")
        .withArgs(user1.address, redeemAmount);

      // Check debt reduction
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(
        ethers.parseEther("500")
      );
      
      // Check ETH was returned (accounting for gas costs)
      const finalETHBalance = await ethers.provider.getBalance(user1.address);
      const expectedETHReturn = ethers.parseEther("0.25"); // 500 USD / 2000 USD per ETH
      expect(finalETHBalance).to.be.closeTo(
        initialETHBalance + expectedETHReturn - gasUsed,
        ethers.parseEther("0.001") // Small tolerance for gas estimation
      );
      
      // Check collateral reduction
      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(
        ethers.parseEther("0.75")
      );
    });

    it("should allow full redemption of all stablecoins", async function () {
      const fullDebt = await collateralManager.getStablecoinDebt(user1.address);
      
      await expect(
        collateralManager.connect(user1).redeemStablecoin(fullDebt)
      )
        .to.emit(collateralManager, "StablecoinRedeemed")
        .withArgs(user1.address, fullDebt);

      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(0);
      expect(await stablecoinToken.balanceOf(user1.address)).to.equal(0);
    });

    it("should handle redemption when ETH price changes", async function () {
      // Change ETH price to $1500
      const newPrice = ethers.parseUnits("1500", 8);
      await mockAggregator.updateAnswer(newPrice);
      
      const redeemAmount = ethers.parseEther("750"); // 750 USD worth
      const expectedETHReturn = ethers.parseEther("0.5"); // 750 USD / 1500 USD per ETH
      
      await collateralManager.connect(user1).redeemStablecoin(redeemAmount);
      
      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(
        ethers.parseEther("0.5") // 1.0 - 0.5
      );
    });

    it("should reject redemption of zero amount", async function () {
      await expect(
        collateralManager.connect(user1).redeemStablecoin(0)
      ).to.be.revertedWithCustomError(collateralManager, "InvalidAmount");
    });

    it("should reject redemption without debt", async function () {
      await expect(
        collateralManager.connect(user2).redeemStablecoin(ethers.parseEther("100"))
      ).to.be.revertedWithCustomError(collateralManager, "NoDebtToRedeem");
    });

    it("should reject redemption of more than debt", async function () {
      const currentDebt = await collateralManager.getStablecoinDebt(user1.address);
      const excessiveAmount = currentDebt + ethers.parseEther("1");
      
      await expect(
        collateralManager.connect(user1).redeemStablecoin(excessiveAmount)
      ).to.be.revertedWithCustomError(collateralManager, "InsufficientDebt");
    });

    it("should reject redemption with stale oracle data", async function () {
      // Fast forward time to make oracle data stale
      await ethers.provider.send("evm_increaseTime", [3700]); // 1 hour + 100 seconds
      await ethers.provider.send("evm_mine", []);
      
      // The PriceOracle contract will throw StalePriceData error before CollateralManager checks
      await expect(
        collateralManager.connect(user1).redeemStablecoin(ethers.parseEther("100"))
      ).to.be.revertedWithCustomError(priceOracle, "StalePriceData");
    });

    it("should handle redemption when collateral is insufficient", async function () {
      // This edge case happens when ETH price drops significantly
      // User has 1 ETH collateral worth $2000, debt of $1000
      // If ETH drops to $500, their collateral is only worth $500
      // When they try to redeem $1000, they should only get back their $500 worth of ETH
      
      const veryLowPrice = ethers.parseUnits("500", 8); // $500 per ETH
      await mockAggregator.updateAnswer(veryLowPrice);
      
      const fullDebt = await collateralManager.getStablecoinDebt(user1.address);
      const initialCollateral = await collateralManager.getCollateralBalance(user1.address);
      
      await collateralManager.connect(user1).redeemStablecoin(fullDebt);
      
      // Should have returned all collateral (1 ETH) even though debt was higher
      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(0);
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(0);
    });

    it("should update system totals correctly", async function () {
      const initialTotalDebt = await collateralManager.totalDebt();
      const initialTotalCollateral = await collateralManager.totalCollateral();
      
      const redeemAmount = ethers.parseEther("500");
      await collateralManager.connect(user1).redeemStablecoin(redeemAmount);
      
      expect(await collateralManager.totalDebt()).to.equal(
        initialTotalDebt - redeemAmount
      );
      
      // Total collateral should decrease by the ETH returned
      const expectedETHReturn = ethers.parseEther("0.25"); // 500 USD / 2000 USD per ETH
      expect(await collateralManager.totalCollateral()).to.equal(
        initialTotalCollateral - expectedETHReturn
      );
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
      const initialETHBalance = await ethers.provider.getBalance(user1.address);
      
      const tx = await collateralManager.connect(user1).withdrawCollateral(withdrawAmount);
      const receipt = await tx.wait();
      const gasUsed = receipt!.gasUsed * receipt!.gasPrice;
      
      await expect(tx)
        .to.emit(collateralManager, "CollateralWithdrawn")
        .withArgs(user1.address, withdrawAmount);

      // Check collateral balance updated
      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(
        ethers.parseEther("1.5")
      );
      
      // Check ETH was transferred to user
      const finalETHBalance = await ethers.provider.getBalance(user1.address);
      expect(finalETHBalance).to.be.closeTo(
        initialETHBalance + withdrawAmount - gasUsed,
        ethers.parseEther("0.001")
      );
    });

    it("should allow withdrawal of all collateral when no debt", async function () {
      // First redeem all stablecoins
      const fullDebt = await collateralManager.getStablecoinDebt(user1.address);
      await collateralManager.connect(user1).redeemStablecoin(fullDebt);
      
      // Now should be able to withdraw all remaining collateral
      const remainingCollateral = await collateralManager.getCollateralBalance(user1.address);
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(remainingCollateral)
      )
        .to.emit(collateralManager, "CollateralWithdrawn")
        .withArgs(user1.address, remainingCollateral);

      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(0);
    });

    it("should calculate collateralization correctly after withdrawal", async function () {
      const withdrawAmount = ethers.parseEther("0.5");
      await collateralManager.connect(user1).withdrawCollateral(withdrawAmount);
      
      // After withdrawal: 1.5 ETH * $2000 = $3000 collateral, $1000 debt
      // Ratio should be 300%
      const ratio = await collateralManager.getCollateralizationRatio(user1.address);
      expect(ratio).to.equal(30000); // 300% in basis points
    });

    it("should reject withdrawal that would break collateralization", async function () {
      const withdrawAmount = ethers.parseEther("1.5"); // Would leave 0.5 ETH = $1000, ratio = 100%
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(withdrawAmount)
      ).to.be.revertedWithCustomError(collateralManager, "BelowMinimumCollateralization");
    });

    it("should reject withdrawal of zero amount", async function () {
      await expect(
        collateralManager.connect(user1).withdrawCollateral(0)
      ).to.be.revertedWithCustomError(collateralManager, "InvalidAmount");
    });

    it("should reject withdrawal of more than available collateral", async function () {
      const excessiveAmount = ethers.parseEther("3.0"); // User only has 2.0 ETH
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(excessiveAmount)
      ).to.be.revertedWithCustomError(collateralManager, "InsufficientCollateral");
    });

    it("should reject withdrawal with stale oracle data", async function () {
      // Fast forward time to make oracle data stale
      await ethers.provider.send("evm_increaseTime", [3700]);
      await ethers.provider.send("evm_mine", []);
      
      // The PriceOracle contract will throw StalePriceData error before CollateralManager checks
      await expect(
        collateralManager.connect(user1).withdrawCollateral(ethers.parseEther("0.1"))
      ).to.be.revertedWithCustomError(priceOracle, "StalePriceData");
    });

    it("should handle withdrawal when ETH price changes", async function () {
      // Increase ETH price to $3000 - this increases collateral value
      const higherPrice = ethers.parseUnits("3000", 8);
      await mockAggregator.updateAnswer(higherPrice);
      
      // Now user can withdraw more because their collateral is worth more
      // 2 ETH * $3000 = $6000, debt = $1000, min ratio = 150%
      // Min collateral needed = $1000 * 1.5 = $1500
      // Max withdrawal = $6000 - $1500 = $4500 worth = 1.5 ETH
      const maxWithdrawal = ethers.parseEther("1.5");
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(maxWithdrawal)
      ).to.not.be.reverted;
      
      expect(await collateralManager.getCollateralBalance(user1.address)).to.equal(
        ethers.parseEther("0.5")
      );
    });

    it("should update system totals correctly", async function () {
      const initialTotalCollateral = await collateralManager.totalCollateral();
      const withdrawAmount = ethers.parseEther("0.5");
      
      await collateralManager.connect(user1).withdrawCollateral(withdrawAmount);
      
      expect(await collateralManager.totalCollateral()).to.equal(
        initialTotalCollateral - withdrawAmount
      );
    });

    it("should maintain precision in collateralization calculations", async function () {
      // Test with small amounts to ensure precision is maintained
      const smallWithdraw = ethers.parseEther("0.001");
      
      await expect(
        collateralManager.connect(user1).withdrawCollateral(smallWithdraw)
      ).to.not.be.reverted;
      
      // Should still be able to calculate ratio correctly
      const ratio = await collateralManager.getCollateralizationRatio(user1.address);
      expect(ratio).to.be.greaterThan(15000); // Still above minimum
    });
  });

  describe("Edge Cases and Security", function () {
    it("should handle multiple users with different positions", async function () {
      // User1: High collateralization
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("2.0") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"));
      
      // User2: Lower collateralization
      await collateralManager.connect(user2).depositCollateral({ 
        value: ethers.parseEther("1.0") 
      });
      await collateralManager.connect(user2).mintStablecoin(ethers.parseEther("1200"));
      
      // Both should be able to redeem independently
      await collateralManager.connect(user1).redeemStablecoin(ethers.parseEther("500"));
      await collateralManager.connect(user2).redeemStablecoin(ethers.parseEther("600"));
      
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(
        ethers.parseEther("500")
      );
      expect(await collateralManager.getStablecoinDebt(user2.address)).to.equal(
        ethers.parseEther("600")
      );
    });

    it("should handle redemption and withdrawal in same transaction block", async function () {
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("3.0") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("1000"));
      
      // Redeem half the debt
      await collateralManager.connect(user1).redeemStablecoin(ethers.parseEther("500"));
      
      // Should be able to withdraw excess collateral in same block
      await collateralManager.connect(user1).withdrawCollateral(ethers.parseEther("1.0"));
      
      // Check final state
      const finalRatio = await collateralManager.getCollateralizationRatio(user1.address);
      expect(finalRatio).to.be.greaterThan(15000); // Still healthy
    });

    it("should handle very small amounts correctly", async function () {
      await collateralManager.connect(user1).depositCollateral({ 
        value: ethers.parseEther("0.1") 
      });
      await collateralManager.connect(user1).mintStablecoin(ethers.parseEther("100"));
      
      // Redeem very small amount
      const smallAmount = ethers.parseEther("0.001");
      await collateralManager.connect(user1).redeemStablecoin(smallAmount);
      
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(
        ethers.parseEther("99.999")
      );
    });

    it("should handle maximum values without overflow", async function () {
      // Test with large but reasonable values
      const largeDeposit = ethers.parseEther("1000"); // 1000 ETH
      await collateralManager.connect(user1).depositCollateral({ 
        value: largeDeposit 
      });
      
      const largeMint = ethers.parseEther("1000000"); // 1M stablecoins
      await collateralManager.connect(user1).mintStablecoin(largeMint);
      
      // Should be able to redeem large amounts
      await collateralManager.connect(user1).redeemStablecoin(ethers.parseEther("500000"));
      
      expect(await collateralManager.getStablecoinDebt(user1.address)).to.equal(
        ethers.parseEther("500000")
      );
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
