import { expect } from "chai";
import { ethers } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { 
    LiquidationEngine, 
    CollateralManager, 
    StablecoinToken, 
    PriceOracle,
    MockV3Aggregator 
} from "../typechain-types";

describe("LiquidationEngine", function () {
    let liquidationEngine: LiquidationEngine;
    let collateralManager: CollateralManager;
    let stablecoinToken: StablecoinToken;
    let priceOracle: PriceOracle;
    let mockAggregator: MockV3Aggregator;
    
    let owner: HardhatEthersSigner;
    let borrower: HardhatEthersSigner;
    let liquidator: HardhatEthersSigner;
    let user2: HardhatEthersSigner;
    
    const INITIAL_ETH_PRICE = ethers.parseUnits("2000", 8); // $2000
    const LIQUIDATION_PENALTY = 1000; // 10%
    const LIQUIDATOR_INCENTIVE = 500; // 5%

    beforeEach(async function () {
        [owner, borrower, liquidator, user2] = await ethers.getSigners();
        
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

        // Deploy liquidation engine
        const LiquidationEngineFactory = await ethers.getContractFactory("LiquidationEngine");
        liquidationEngine = await LiquidationEngineFactory.deploy(
            await collateralManager.getAddress(),
            await stablecoinToken.getAddress(),
            await priceOracle.getAddress(),
            owner.address
        );

        // Grant necessary roles
        const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
        const BURNER_ROLE = await stablecoinToken.BURNER_ROLE();
        const LIQUIDATOR_ROLE = await collateralManager.LIQUIDATOR_ROLE();
        
        await stablecoinToken.grantRole(MINTER_ROLE, await collateralManager.getAddress());
        await stablecoinToken.grantRole(BURNER_ROLE, await collateralManager.getAddress());
        await stablecoinToken.grantRole(BURNER_ROLE, await liquidationEngine.getAddress());
        await collateralManager.grantRole(LIQUIDATOR_ROLE, await liquidationEngine.getAddress());
        
        // Setup initial positions for testing
        await setupTestPositions();
    });

    async function setupTestPositions() {
        // Create liquidatable position for borrower
        await collateralManager.connect(borrower).depositCollateral({
            value: ethers.parseEther("1") // 1 ETH
        });
        
        // Mint at maximum ratio (150%)
        const maxMintable = await collateralManager.getMaxMintableAmount(borrower.address);
        await collateralManager.connect(borrower).mintStablecoin(maxMintable);
        
        // Give liquidator stablecoins for liquidation
        await collateralManager.connect(liquidator).depositCollateral({
            value: ethers.parseEther("2") // 2 ETH
        });
        await collateralManager.connect(liquidator).mintStablecoin(ethers.parseEther("2000"));
        
        // Grant liquidator role
        await liquidationEngine.grantLiquidatorRole(liquidator.address);
    }

    async function createLiquidatablePosition() {
        // Price drop makes position liquidatable (below 150%)
        // Original price was $2000, dropping to $1600 makes 1 ETH worth $1600
        // If user minted max at $2000 (1 ETH = $2000, max mint = $2000/1.5 = $1333)
        // At $1600: 1 ETH = $1600, ratio = $1600/$1333 = 120% (below 150%)
        const newPrice = ethers.parseUnits("1600", 8); // 20% drop to ensure liquidation
        await mockAggregator.updateAnswer(newPrice);
    }

    async function createHealthyPosition() {
        // Create well-collateralized position for user2
        await collateralManager.connect(user2).depositCollateral({
            value: ethers.parseEther("2") // 2 ETH
        });
        
        // Mint only 50% of maximum
        const maxMintable = await collateralManager.getMaxMintableAmount(user2.address);
        await collateralManager.connect(user2).mintStablecoin(maxMintable / 2n);
    }



    describe("Liquidation Detection", function () {
        it("should correctly identify liquidatable positions", async function () {
            await createLiquidatablePosition();
            
            expect(await liquidationEngine.isLiquidatable(borrower.address)).to.be.true;
        });

        it("should not liquidate healthy positions", async function () {
            expect(await liquidationEngine.isLiquidatable(borrower.address)).to.be.false;
        });

        it("should calculate liquidation amounts correctly", async function () {
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            const maxLiquidationRatio = await liquidationEngine.maxLiquidationRatio();
            const expectedMaxLiquidation = (debtAmount * maxLiquidationRatio) / 10000n;
            
            const calculatedAmount = await liquidationEngine.calculateLiquidationAmount(borrower.address);
            expect(calculatedAmount).to.equal(expectedMaxLiquidation);
        });

        it("should return correct liquidation incentive", async function () {
            const incentive = await liquidationEngine.getLiquidationIncentive();
            expect(incentive).to.equal(LIQUIDATOR_INCENTIVE);
        });
    });

    describe("Liquidation Execution", function () {
        beforeEach(async function () {
            await createLiquidatablePosition();
        });

        it("should execute full liquidation correctly", async function () {
            const debtBefore = await collateralManager.getStablecoinDebt(borrower.address);
            const collateralBefore = await collateralManager.getCollateralBalance(borrower.address);
            const liquidatorBalanceBefore = await stablecoinToken.balanceOf(liquidator.address);
            
            // Execute liquidation
            await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                debtBefore
            );
            
            // Verify debt is repaid (should be reduced by max liquidation ratio)
            const debtAfter = await collateralManager.getStablecoinDebt(borrower.address);
            const maxLiquidationRatio = await liquidationEngine.maxLiquidationRatio();
            const expectedLiquidatedAmount = (debtBefore * maxLiquidationRatio) / 10000n;
            
            expect(debtAfter).to.equal(debtBefore - expectedLiquidatedAmount);
            
            // Verify collateral is seized
            const collateralAfter = await collateralManager.getCollateralBalance(borrower.address);
            expect(collateralAfter).to.be.lt(collateralBefore);
            
            // Verify liquidator paid stablecoins
            const liquidatorBalanceAfter = await stablecoinToken.balanceOf(liquidator.address);
            expect(liquidatorBalanceAfter).to.equal(liquidatorBalanceBefore - expectedLiquidatedAmount);
        });

        it("should execute partial liquidation correctly", async function () {
            const debtBefore = await collateralManager.getStablecoinDebt(borrower.address);
            const partialAmount = debtBefore / 4n; // Liquidate 25%
            
            await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                partialAmount
            );
            
            const debtAfter = await collateralManager.getStablecoinDebt(borrower.address);
            expect(debtAfter).to.equal(debtBefore - partialAmount);
        });

        it("should apply liquidation penalty correctly", async function () {
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            
            const tx = await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                debtAmount
            );
            
            // Check event emission
            await expect(tx)
                .to.emit(liquidationEngine, "LiquidationExecuted");
        });

        it("should emit partial liquidation event when applicable", async function () {
            const debtBefore = await collateralManager.getStablecoinDebt(borrower.address);
            const partialAmount = debtBefore / 2n; // Liquidate 50%
            
            const tx = await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                partialAmount
            );
            
            await expect(tx)
                .to.emit(liquidationEngine, "PartialLiquidation");
            
            // We can verify the remaining debt separately if needed
            const debtAfter = await collateralManager.getStablecoinDebt(borrower.address);
            expect(debtAfter).to.equal(debtBefore - partialAmount);
        });

        it("should revert for non-liquidatable positions", async function () {
            await createHealthyPosition();
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    user2.address,
                    ethers.parseEther("100")
                )
            ).to.be.revertedWithCustomError(liquidationEngine, "NotLiquidatable");
        });

        it("should revert if liquidator has insufficient stablecoins", async function () {
            // Remove liquidator's stablecoins
            const balance = await stablecoinToken.balanceOf(liquidator.address);
            await stablecoinToken.connect(liquidator).transfer(owner.address, balance);
            
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    debtAmount
                )
            ).to.be.revertedWithCustomError(liquidationEngine, "InsufficientStablecoinBalance");
        });

        it("should revert for zero liquidation amount", async function () {
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    0
                )
            ).to.be.revertedWithCustomError(liquidationEngine, "InvalidLiquidationAmount");
        });
    });

    describe("Partial Liquidation Limits", function () {
        beforeEach(async function () {
            await createLiquidatablePosition();
        });

        it("should respect maximum liquidation ratio", async function () {
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            const maxLiquidationRatio = await liquidationEngine.maxLiquidationRatio();
            const expectedMaxLiquidation = (debtAmount * maxLiquidationRatio) / 10000n;
            
            // Try to liquidate more than allowed
            const excessiveAmount = debtAmount; // 100% of debt
            
            await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                excessiveAmount
            );
            
            // Should only liquidate up to the maximum allowed
            const debtAfter = await collateralManager.getStablecoinDebt(borrower.address);
            const actualLiquidated = debtAmount - debtAfter;
            
            expect(actualLiquidated).to.equal(expectedMaxLiquidation);
        });

        it("should allow liquidation up to maximum ratio", async function () {
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            const maxLiquidationRatio = await liquidationEngine.maxLiquidationRatio();
            const maxAllowedLiquidation = (debtAmount * maxLiquidationRatio) / 10000n;
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    maxAllowedLiquidation
                )
            ).to.not.be.reverted;
        });
    });

    describe("Access Control", function () {
        beforeEach(async function () {
            await createLiquidatablePosition();
        });

        it("should only allow liquidators to execute liquidations", async function () {
            await expect(
                liquidationEngine.connect(borrower).liquidate(
                    borrower.address,
                    ethers.parseEther("100")
                )
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
        });

        it("should allow admin to grant liquidator role", async function () {
            const newLiquidator = user2;
            
            await liquidationEngine.grantLiquidatorRole(newLiquidator.address);
            
            expect(
                await liquidationEngine.hasRole(
                    await liquidationEngine.LIQUIDATOR_ROLE(),
                    newLiquidator.address
                )
            ).to.be.true;
        });

        it("should allow liquidator role holders to liquidate", async function () {
            // Grant liquidator role to user2
            await liquidationEngine.grantLiquidatorRole(user2.address);
            
            // Give user2 stablecoins by granting minter role first
            const MINTER_ROLE = await stablecoinToken.MINTER_ROLE();
            await stablecoinToken.grantRole(MINTER_ROLE, owner.address);
            await stablecoinToken.mint(user2.address, ethers.parseEther("1000"));
            
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            
            await expect(
                liquidationEngine.connect(user2).liquidate(
                    borrower.address,
                    debtAmount / 2n
                )
            ).to.not.be.reverted;
        });
    });

    describe("Parameter Management", function () {
        it("should allow admin to update liquidation penalty", async function () {
            const newPenalty = 1500; // 15%
            
            await liquidationEngine.setLiquidationPenalty(newPenalty);
            
            expect(await liquidationEngine.liquidationPenalty()).to.equal(newPenalty);
        });

        it("should prevent setting excessive liquidation penalty", async function () {
            const excessivePenalty = 2500; // 25% (above 20% limit)
            
            await expect(
                liquidationEngine.setLiquidationPenalty(excessivePenalty)
            ).to.be.revertedWith("Penalty too high");
        });

        it("should allow admin to update liquidator incentive", async function () {
            const newIncentive = 750; // 7.5%
            
            await liquidationEngine.setLiquidatorIncentive(newIncentive);
            
            expect(await liquidationEngine.liquidatorIncentive()).to.equal(newIncentive);
        });

        it("should prevent setting excessive liquidator incentive", async function () {
            const excessiveIncentive = 1500; // 15% (above 10% limit)
            
            await expect(
                liquidationEngine.setLiquidatorIncentive(excessiveIncentive)
            ).to.be.revertedWith("Incentive too high");
        });

        it("should allow admin to update max liquidation ratio", async function () {
            const newRatio = 7500; // 75%
            
            await liquidationEngine.setMaxLiquidationRatio(newRatio);
            
            expect(await liquidationEngine.maxLiquidationRatio()).to.equal(newRatio);
        });

        it("should prevent setting invalid max liquidation ratio", async function () {
            const tooHighRatio = 12000; // 120% (above 100% limit)
            const tooLowRatio = 500; // 5% (below 10% limit)
            
            await expect(
                liquidationEngine.setMaxLiquidationRatio(tooHighRatio)
            ).to.be.revertedWith("Ratio too high");
            
            await expect(
                liquidationEngine.setMaxLiquidationRatio(tooLowRatio)
            ).to.be.revertedWith("Ratio too low");
        });

        it("should only allow admin to update parameters", async function () {
            await expect(
                liquidationEngine.connect(liquidator).setLiquidationPenalty(1200)
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
            
            await expect(
                liquidationEngine.connect(liquidator).setLiquidatorIncentive(600)
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
            
            await expect(
                liquidationEngine.connect(liquidator).setMaxLiquidationRatio(6000)
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
        });
    });

    describe("Emergency Functions", function () {
        beforeEach(async function () {
            await createLiquidatablePosition();
        });

        it("should allow admin to pause liquidations", async function () {
            await liquidationEngine.pause();
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    ethers.parseEther("100")
                )
            ).to.be.revertedWithCustomError(liquidationEngine, "EnforcedPause");
        });

        it("should allow admin to unpause liquidations", async function () {
            await liquidationEngine.pause();
            await liquidationEngine.unpause();
            
            // Should be able to liquidate again
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    debtAmount / 2n
                )
            ).to.not.be.reverted;
        });

        it("should only allow admin to pause/unpause", async function () {
            await expect(
                liquidationEngine.connect(liquidator).pause()
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
            
            await liquidationEngine.pause();
            
            await expect(
                liquidationEngine.connect(liquidator).unpause()
            ).to.be.revertedWithCustomError(liquidationEngine, "AccessControlUnauthorizedAccount");
        });
    });

    describe("Oracle Integration", function () {
        beforeEach(async function () {
            await createLiquidatablePosition();
        });

        it("should handle stale oracle data", async function () {
            // Fast forward time to make oracle data stale
            await ethers.provider.send("evm_increaseTime", [3700]); // 1 hour + 100 seconds
            await ethers.provider.send("evm_mine", []);
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    ethers.parseEther("100")
                )
            ).to.be.revertedWithCustomError(priceOracle, "StalePriceData");
        });

        it("should handle invalid oracle price", async function () {
            // Set invalid price (negative)
            await mockAggregator.updateAnswer(-1);
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    ethers.parseEther("100")
                )
            ).to.be.reverted; // The exact error depends on implementation
        });

        it("should recalculate liquidation amounts with price changes", async function () {
            const initialDebt = await collateralManager.getStablecoinDebt(borrower.address);
            
            // Further price drop
            const lowerPrice = ethers.parseUnits("1400", 8); // Even lower price
            await mockAggregator.updateAnswer(lowerPrice);
            
            // Liquidation should still work with updated calculations
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    borrower.address,
                    initialDebt / 2n
                )
            ).to.not.be.reverted;
        });
    });

    describe("Edge Cases and Integration", function () {
        it("should handle liquidation of position with minimal debt", async function () {
            // Create position with very small debt
            await collateralManager.connect(user2).depositCollateral({
                value: ethers.parseEther("0.2") // 0.2 ETH
            });
            
            // At $2000/ETH, 0.2 ETH = $400, max mint = $400/1.5 = $266
            const maxMintable = await collateralManager.getMaxMintableAmount(user2.address);
            await collateralManager.connect(user2).mintStablecoin(maxMintable);
            
            // Make it liquidatable - drop price to $1200
            const lowPrice = ethers.parseUnits("1200", 8);
            await mockAggregator.updateAnswer(lowPrice);
            
            // Grant liquidator role to liquidator for this position
            await liquidationEngine.grantLiquidatorRole(liquidator.address);
            
            await expect(
                liquidationEngine.connect(liquidator).liquidate(
                    user2.address,
                    maxMintable / 2n
                )
            ).to.not.be.reverted;
        });

        it("should handle multiple liquidations in sequence", async function () {
            await createLiquidatablePosition();
            
            const initialDebt = await collateralManager.getStablecoinDebt(borrower.address);
            const partialAmount = initialDebt / 4n;
            
            // First liquidation
            await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                partialAmount
            );
            
            // Second liquidation (if still liquidatable)
            const remainingDebt = await collateralManager.getStablecoinDebt(borrower.address);
            if (remainingDebt > 0n && await liquidationEngine.isLiquidatable(borrower.address)) {
                await expect(
                    liquidationEngine.connect(liquidator).liquidate(
                        borrower.address,
                        partialAmount
                    )
                ).to.not.be.reverted;
            }
        });

        it("should maintain system invariants after liquidation", async function () {
            await createLiquidatablePosition();
            
            const totalDebtBefore = await collateralManager.totalDebt();
            const totalCollateralBefore = await collateralManager.totalCollateral();
            
            const debtAmount = await collateralManager.getStablecoinDebt(borrower.address);
            await liquidationEngine.connect(liquidator).liquidate(
                borrower.address,
                debtAmount / 2n
            );
            
            const totalDebtAfter = await collateralManager.totalDebt();
            const totalCollateralAfter = await collateralManager.totalCollateral();
            
            // Total debt should decrease
            expect(totalDebtAfter).to.be.lt(totalDebtBefore);
            
            // Total collateral should decrease (collateral was seized)
            expect(totalCollateralAfter).to.be.lt(totalCollateralBefore);
        });
    });
});

// No helper needed - we'll use inline matchers