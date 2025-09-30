import { expect } from "chai";
import { ethers } from "hardhat";
import { PriceOracle, MockV3Aggregator } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

describe("PriceOracle", function () {
    let priceOracle: PriceOracle;
    let mockAggregator: MockV3Aggregator;
    let owner: HardhatEthersSigner;
    let user: HardhatEthersSigner;

    const INITIAL_PRICE = ethers.parseUnits("2000", 8); // $2000 with 8 decimals
    const MAX_PRICE_AGE = 3600; // 1 hour
    const PRICE_DEVIATION_THRESHOLD = 500; // 5%

    beforeEach(async function () {
        [owner, user] = await ethers.getSigners();

        // Deploy mock Chainlink aggregator
        const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
        mockAggregator = await MockV3AggregatorFactory.deploy(8, INITIAL_PRICE);

        // Deploy PriceOracle
        const PriceOracleFactory = await ethers.getContractFactory("PriceOracle");
        priceOracle = await PriceOracleFactory.deploy(
            await mockAggregator.getAddress(),
            MAX_PRICE_AGE,
            PRICE_DEVIATION_THRESHOLD
        );
    });

    describe("Deployment", function () {
        it("Should set the correct initial parameters", async function () {
            expect(await priceOracle.maxPriceAge()).to.equal(MAX_PRICE_AGE);
            expect(await priceOracle.priceDeviationThreshold()).to.equal(PRICE_DEVIATION_THRESHOLD);
            expect(await priceOracle.fallbackActive()).to.be.false;
        });

        it("Should revert with invalid constructor parameters", async function () {
            const PriceOracleFactory = await ethers.getContractFactory("PriceOracle");
            
            await expect(
                PriceOracleFactory.deploy(ethers.ZeroAddress, MAX_PRICE_AGE, PRICE_DEVIATION_THRESHOLD)
            ).to.be.revertedWith("Invalid price feed address");
        });
    });

    describe("Price Retrieval", function () {
        it("Should return the latest price from Chainlink", async function () {
            const [price, timestamp] = await priceOracle.getLatestPrice();
            expect(price).to.equal(INITIAL_PRICE);
            expect(timestamp).to.be.gt(0);
        });

        it("Should revert with stale price data", async function () {
            // Fast forward time beyond max age
            await ethers.provider.send("evm_increaseTime", [MAX_PRICE_AGE + 1]);
            await ethers.provider.send("evm_mine", []);

            await expect(priceOracle.getLatestPrice())
                .to.be.revertedWithCustomError(priceOracle, "StalePriceData");
        });

        it("Should revert with invalid price data", async function () {
            // Update mock aggregator with invalid price
            await mockAggregator.updateAnswer(0);

            await expect(priceOracle.getLatestPrice())
                .to.be.revertedWithCustomError(priceOracle, "InvalidPriceData");
        });
    });

    describe("Price Validation", function () {
        it("Should validate price within deviation threshold", async function () {
            const expectedPrice = ethers.parseUnits("2050", 8); // 2.5% difference
            const [price, timestamp] = await priceOracle.getValidatedPrice(expectedPrice);
            expect(price).to.equal(INITIAL_PRICE);
        });

        it("Should revert when price deviation exceeds threshold", async function () {
            const expectedPrice = ethers.parseUnits("1800", 8); // 10% difference
            
            await expect(priceOracle.getValidatedPrice(expectedPrice))
                .to.be.revertedWithCustomError(priceOracle, "PriceDeviationTooHigh");
        });
    });

    describe("Fallback Mechanism", function () {
        it("Should activate fallback mode", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            
            await expect(priceOracle.activateFallback(fallbackPrice))
                .to.emit(priceOracle, "FallbackActivated");

            expect(await priceOracle.fallbackActive()).to.be.true;
        });

        it("Should return fallback price when active", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            await priceOracle.activateFallback(fallbackPrice);

            const [price, timestamp] = await priceOracle.getLatestPrice();
            expect(price).to.equal(fallbackPrice);
        });

        it("Should deactivate fallback mode", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            await priceOracle.activateFallback(fallbackPrice);
            
            await expect(priceOracle.deactivateFallback())
                .to.emit(priceOracle, "FallbackDeactivated");

            expect(await priceOracle.fallbackActive()).to.be.false;
        });

        it("Should only allow owner to manage fallback", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            
            await expect(priceOracle.connect(user).activateFallback(fallbackPrice))
                .to.be.revertedWithCustomError(priceOracle, "OwnableUnauthorizedAccount");
        });
    });

    describe("Configuration Management", function () {
        it("Should update configuration parameters", async function () {
            const newMaxAge = 7200;
            const newThreshold = 1000;

            await expect(priceOracle.updateConfiguration(newMaxAge, newThreshold))
                .to.emit(priceOracle, "ConfigurationUpdated")
                .withArgs(newMaxAge, newThreshold);

            expect(await priceOracle.maxPriceAge()).to.equal(newMaxAge);
            expect(await priceOracle.priceDeviationThreshold()).to.equal(newThreshold);
        });

        it("Should revert with invalid configuration", async function () {
            await expect(priceOracle.updateConfiguration(0, PRICE_DEVIATION_THRESHOLD))
                .to.be.revertedWithCustomError(priceOracle, "InvalidConfiguration");
        });
    });

  
    describe("Aggregator Management", function () {
        it("Should return the correct aggregator address", async function () {
            expect(await priceOracle.getAggregatorAddress()).to.equal(await mockAggregator.getAddress());
        });

        it("Should update aggregator address", async function () {
            // Deploy a new mock aggregator
            const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
            const newMockAggregator = await MockV3AggregatorFactory.deploy(8, INITIAL_PRICE);

            await expect(priceOracle.updateAggregator(await newMockAggregator.getAddress()))
                .to.emit(priceOracle, "AggregatorUpdated")
                .withArgs(await mockAggregator.getAddress(), await newMockAggregator.getAddress());

            expect(await priceOracle.getAggregatorAddress()).to.equal(await newMockAggregator.getAddress());
        });

        it("Should revert when updating to invalid aggregator", async function () {
            await expect(priceOracle.updateAggregator(ethers.ZeroAddress))
                .to.be.revertedWith("Invalid price feed address");
        });

        it("Should revert when updating to non-functional aggregator", async function () {
            // Deploy a contract that doesn't implement AggregatorV3Interface
            const SimpleContract = await ethers.getContractFactory("StablecoinToken");
            const nonAggregator = await SimpleContract.deploy("Test", "TEST", owner.address);

            await expect(priceOracle.updateAggregator(await nonAggregator.getAddress()))
                .to.be.revertedWithCustomError(priceOracle, "ChainlinkOracleError");
        });

        it("Should only allow owner to update aggregator", async function () {
            const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
            const newMockAggregator = await MockV3AggregatorFactory.deploy(8, INITIAL_PRICE);

            await expect(priceOracle.connect(user).updateAggregator(await newMockAggregator.getAddress()))
                .to.be.revertedWithCustomError(priceOracle, "OwnableUnauthorizedAccount");
        });
    });


    describe("Metadata Functions", function () {
        it("Should return correct decimals", async function () {
            expect(await priceOracle.getDecimals()).to.equal(8);
        });

        it("Should return correct description", async function () {
            expect(await priceOracle.getDescription()).to.equal("Mock ETH/USD");
        });
    });

    describe("Emergency Controls", function () {
        it("Should pause and unpause the contract", async function () {
            await priceOracle.pause();
            
            await expect(priceOracle.getLatestPrice())
                .to.be.revertedWithCustomError(priceOracle, "EnforcedPause");

            await priceOracle.unpause();
            
            // Should work again after unpause
            const [price] = await priceOracle.getLatestPrice();
            expect(price).to.equal(INITIAL_PRICE);
        });

        it("Should only allow owner to pause/unpause", async function () {
            await expect(priceOracle.connect(user).pause())
                .to.be.revertedWithCustomError(priceOracle, "OwnableUnauthorizedAccount");

            await priceOracle.pause();
            
            await expect(priceOracle.connect(user).unpause())
                .to.be.revertedWithCustomError(priceOracle, "OwnableUnauthorizedAccount");
        });
    });

    describe("Price Data Freshness", function () {
        it("Should correctly identify fresh price data", async function () {
            expect(await priceOracle.isPriceDataFresh()).to.be.true;
        });

        it("Should correctly identify stale price data", async function () {
            await ethers.provider.send("evm_increaseTime", [MAX_PRICE_AGE + 1]);
            await ethers.provider.send("evm_mine", []);

            expect(await priceOracle.isPriceDataFresh()).to.be.false;
        });

        it("Should handle freshness check with fallback active", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            await priceOracle.activateFallback(fallbackPrice);

            expect(await priceOracle.isPriceDataFresh()).to.be.true;

            // Fast forward time to make fallback stale
            await ethers.provider.send("evm_increaseTime", [MAX_PRICE_AGE + 1]);
            await ethers.provider.send("evm_mine", []);

            expect(await priceOracle.isPriceDataFresh()).to.be.false;
        });
    });


    describe("Interface Compliance", function () {
        it("Should implement all IPriceOracle functions", async function () {
            // Test that all interface functions are callable
            await priceOracle.getLatestPrice();
            await priceOracle.getValidatedPrice(INITIAL_PRICE);
            await priceOracle.isPriceDataFresh();
            await priceOracle.getDecimals();
            await priceOracle.getDescription();
            await priceOracle.getAggregatorAddress();
            
            // Owner-only functions
            const newMaxAge = 7200;
            const newThreshold = 1000;
            await priceOracle.updateConfiguration(newMaxAge, newThreshold);
            
            const fallbackPrice = ethers.parseUnits("1900", 8);
            await priceOracle.activateFallback(fallbackPrice);
            await priceOracle.deactivateFallback();
            
            await priceOracle.pause();
            await priceOracle.unpause();
        });
    });

 
    describe("Edge Cases and Error Scenarios", function () {
        it("Should handle zero expected price in validation", async function () {
            // Should not revert with zero expected price
            const [price, timestamp] = await priceOracle.getValidatedPrice(0);
            expect(price).to.equal(INITIAL_PRICE);
        });

        it("Should handle negative expected price in validation", async function () {
            // Should not revert with negative expected price (treated as zero)
            const [price, timestamp] = await priceOracle.getValidatedPrice(-100);
            expect(price).to.equal(INITIAL_PRICE);
        });

        it("Should revert with invalid fallback price", async function () {
            await expect(priceOracle.activateFallback(0))
                .to.be.revertedWith("Invalid fallback price");

            await expect(priceOracle.activateFallback(-100))
                .to.be.revertedWith("Invalid fallback price");
        });

        it("Should handle aggregator update during fallback mode", async function () {
            const fallbackPrice = ethers.parseUnits("1900", 8);
            await priceOracle.activateFallback(fallbackPrice);

            // Should still be able to update aggregator during fallback
            const MockV3AggregatorFactory = await ethers.getContractFactory("MockV3Aggregator");
            const newMockAggregator = await MockV3AggregatorFactory.deploy(8, INITIAL_PRICE);

            await expect(priceOracle.updateAggregator(await newMockAggregator.getAddress()))
                .to.emit(priceOracle, "AggregatorUpdated");
        });
    });
});
