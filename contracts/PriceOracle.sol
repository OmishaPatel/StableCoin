// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "./interfaces/IPriceOracle.sol";

// Custom errors for gas-efficient error handling
error InvalidPriceData(int256 price);
error StalePriceData(uint256 lastUpdate, uint256 maxAge);
error ChainlinkOracleError();
error PriceDeviationTooHigh(int256 currentPrice, int256 expectedPrice);
error InvalidConfiguration(uint256 value);

/**
 * @title PriceOracle
 * @dev Provides ETH/USD price data using Chainlink oracles with validation and fallback mechanisms
 * @notice This contract integrates with Chainlink's decentralized oracle network to provide
 *         reliable price feeds for the stablecoin system's collateralization calculations
 */
contract PriceOracle is IPriceOracle, Ownable, Pausable {
    // Chainlink price feed interface
    AggregatorV3Interface internal priceFeed;
    
    // Configuration parameters
    uint256 public maxPriceAge; // Maximum age of price data in seconds
    uint256 public priceDeviationThreshold; // Maximum allowed price deviation (basis points)
    uint256 public constant PRICE_PRECISION = 1e8; // Chainlink price precision
    uint256 public constant BASIS_POINTS = 10000; // 100% in basis points
    
    // Fallback price data
    int256 private fallbackPrice;
    uint256 private fallbackTimestamp;
    bool public fallbackActive;

    /**
     * @dev Constructor sets up the Chainlink price feed and initial configuration
     * @param _priceFeed Address of the Chainlink ETH/USD price feed
     * @param _maxPriceAge Maximum age of acceptable price data (e.g., 3600 for 1 hour)
     * @param _priceDeviationThreshold Maximum price deviation in basis points (e.g., 500 for 5%)
     */
    constructor(
        address _priceFeed,
        uint256 _maxPriceAge,
        uint256 _priceDeviationThreshold
    ) Ownable(msg.sender) {
        require(_priceFeed != address(0), "Invalid price feed address");
        require(_maxPriceAge > 0, "Max price age must be positive");
        require(_priceDeviationThreshold <= BASIS_POINTS, "Invalid deviation threshold");
        
        priceFeed = AggregatorV3Interface(_priceFeed);
        maxPriceAge = _maxPriceAge;
        priceDeviationThreshold = _priceDeviationThreshold;
        
        // Verify the price feed is working
        _validatePriceFeed();
    }

    /**
     * @dev Gets the latest ETH/USD price with validation
     * @return price The latest price (8 decimals)
     * @return timestamp When the price was last updated
     */
    function getLatestPrice() external view whenNotPaused returns (int256 price, uint256 timestamp) {
        if (fallbackActive) {
            return (fallbackPrice, fallbackTimestamp);
        }
        
        try priceFeed.latestRoundData() returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        ) {
            // Validate price data
            if (answer <= 0) {
                revert InvalidPriceData(answer);
            }
            
            // Check if data is fresh
            if (block.timestamp - updatedAt > maxPriceAge) {
                revert StalePriceData(updatedAt, maxPriceAge);
            }
            
            // Validate round data consistency
            if (updatedAt == 0 || roundId != answeredInRound) {
                revert ChainlinkOracleError();
            }
            
            return (answer, updatedAt);
        } catch {
            revert ChainlinkOracleError();
        }
    }

    /**
     * @dev Gets price with additional validation against expected range
     * @param expectedPrice Expected price for deviation check
     * @return price The validated price
     * @return timestamp When the price was last updated
     */
    function getValidatedPrice(int256 expectedPrice) external view returns (int256 price, uint256 timestamp) {
        (price, timestamp) = this.getLatestPrice();
        
        if (expectedPrice > 0) {
            uint256 deviation = _calculateDeviation(price, expectedPrice);
            if (deviation > priceDeviationThreshold) {
                revert PriceDeviationTooHigh(price, expectedPrice);
            }
        }
        
        return (price, timestamp);
    }

    /**
     * @dev Checks if the current price data is fresh
     * @return bool True if data is within the acceptable age limit
     */
    function isPriceDataFresh() external view returns (bool) {
        if (fallbackActive) {
            return block.timestamp - fallbackTimestamp <= maxPriceAge;
        }
        
        try priceFeed.latestRoundData() returns (
            uint80,
            int256,
            uint256,
            uint256 updatedAt,
            uint80
        ) {
            return block.timestamp - updatedAt <= maxPriceAge;
        } catch {
            return false;
        }
    }

    /**
     * @dev Gets the number of decimals in the price feed
     * @return uint8 Number of decimals (typically 8 for USD pairs)
     */
    function getDecimals() external view returns (uint8) {
        return priceFeed.decimals();
    }

    /**
     * @dev Gets the description of the price feed
     * @return string Description (e.g., "ETH / USD")
     */
    function getDescription() external view returns (string memory) {
        return priceFeed.description();
    }

    /**
     * @dev Gets the Chainlink aggregator address
     * @return Address of the Chainlink price feed
     */
    function getAggregatorAddress() external view returns (address) {
        return address(priceFeed);
    }

    /**
     * @dev Updates the Chainlink price feed address
     * @param newAggregator Address of the new price feed
     */
    function updateAggregator(address newAggregator) external onlyOwner {
        require(newAggregator != address(0), "Invalid price feed address");
        
        address oldAggregator = address(priceFeed);
        
        // Test the new price feed before updating
        AggregatorV3Interface newFeed = AggregatorV3Interface(newAggregator);
        try newFeed.latestRoundData() returns (uint80, int256, uint256, uint256, uint80) {
            priceFeed = newFeed;
            emit AggregatorUpdated(oldAggregator, newAggregator);
        } catch {
            revert ChainlinkOracleError();
        }
    }

    /**
     * @dev Activates fallback mode with a manually set price
     * @param _fallbackPrice The fallback price to use
     */
    function activateFallback(int256 _fallbackPrice) external onlyOwner {
        require(_fallbackPrice > 0, "Invalid fallback price");
        
        fallbackPrice = _fallbackPrice;
        fallbackTimestamp = block.timestamp;
        fallbackActive = true;
        
        emit FallbackActivated(_fallbackPrice, block.timestamp);
    }

    /**
     * @dev Deactivates fallback mode and returns to Chainlink feeds
     */
    function deactivateFallback() external onlyOwner {
        // Verify Chainlink feed is working before deactivating fallback
        _validatePriceFeed();
        
        fallbackActive = false;
        fallbackPrice = 0;
        fallbackTimestamp = 0;
        
        emit FallbackDeactivated();
    }

    /**
     * @dev Updates configuration parameters
     * @param _maxPriceAge New maximum price age in seconds
     * @param _priceDeviationThreshold New price deviation threshold in basis points
     */
    function updateConfiguration(
        uint256 _maxPriceAge,
        uint256 _priceDeviationThreshold
    ) external onlyOwner {
        if (_maxPriceAge == 0) revert InvalidConfiguration(_maxPriceAge);
        if (_priceDeviationThreshold > BASIS_POINTS) revert InvalidConfiguration(_priceDeviationThreshold);
        
        maxPriceAge = _maxPriceAge;
        priceDeviationThreshold = _priceDeviationThreshold;
        
        emit ConfigurationUpdated(_maxPriceAge, _priceDeviationThreshold);
    }

    /**
     * @dev Emergency pause function
     */
    function pause() external onlyOwner {
        _pause();
    }

    /**
     * @dev Unpause function
     */
    function unpause() external onlyOwner {
        _unpause();
    }

    /**
     * @dev Internal function to validate the price feed is working
     */
    function _validatePriceFeed() internal view {
        try priceFeed.latestRoundData() returns (
            uint80,
            int256 answer,
            uint256,
            uint256 updatedAt,
            uint80
        ) {
            require(answer > 0, "Invalid price from feed");
            require(updatedAt > 0, "Invalid timestamp from feed");
        } catch {
            revert ChainlinkOracleError();
        }
    }

    /**
     * @dev Calculates percentage deviation between two prices
     * @param currentPrice The current price
     * @param expectedPrice The expected price
     * @return deviation Deviation in basis points
     */
    function _calculateDeviation(int256 currentPrice, int256 expectedPrice) internal pure returns (uint256) {
        if (expectedPrice == 0) return 0;
        
        uint256 diff = currentPrice > expectedPrice 
            ? uint256(currentPrice - expectedPrice)
            : uint256(expectedPrice - currentPrice);
            
        return (diff * BASIS_POINTS) / uint256(expectedPrice);
    }
}
