// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title IPriceOracle
 * @dev Interface for price oracle integration (Chainlink)
 * @notice Provides ETH/USD price data with validation and freshness checks
 * Critical for accurate collateralization calculations in DeFi protocols
 */
interface IPriceOracle {
    /**
     * @notice Gets the latest ETH/USD price from Chainlink
     * @dev Returns price with 8 decimals (Chainlink standard)
     * @return price Latest price in USD (8 decimals)
     * @return timestamp When the price was last updated
     */
    function getLatestPrice() external view returns (int256 price, uint256 timestamp);

    /**
     * @notice Gets price with additional validation against expected range
     * @dev Helps detect price manipulation or oracle failures
     * @param expectedPrice Expected price for deviation check
     * @return price The validated price
     * @return timestamp When the price was last updated
     */
    function getValidatedPrice(int256 expectedPrice) external view returns (int256 price, uint256 timestamp);

    /**
     * @notice Checks if the current price data is fresh
     * @dev Uses the contract's configured maxPriceAge parameter
     * @return bool True if data is within the acceptable age limit
     */
    function isPriceDataFresh() external view returns (bool);

    /**
     * @notice Gets the number of decimals in the price feed
     * @dev Chainlink ETH/USD typically uses 8 decimals
     * @return uint8 Number of decimals
     */
    function getDecimals() external view returns (uint8);

    /**
     * @notice Gets the description of the price feed
     * @dev Returns description like "ETH / USD"
     * @return string Description of the price pair
     */
    function getDescription() external view returns (string memory);

    /**
     * @notice Gets the Chainlink aggregator address
     * @dev Useful for verification and monitoring
     * @return Address of the Chainlink price feed
     */
    function getAggregatorAddress() external view returns (address);

    /**
     * @notice Emergency function to update price feed address
     * @dev Only callable by admin in case Chainlink updates their contracts
     * @param newAggregator Address of new Chainlink aggregator
     */
    function updateAggregator(address newAggregator) external;

    /**
     * @notice Activates fallback mode with a manually set price
     * @dev Only callable by owner in emergency situations
     * @param fallbackPrice The fallback price to use
     */
    function activateFallback(int256 fallbackPrice) external;

    /**
     * @notice Deactivates fallback mode and returns to Chainlink feeds
     * @dev Only callable by owner when Chainlink feeds are restored
     */
    function deactivateFallback() external;

    /**
     * @notice Updates configuration parameters
     * @dev Allows adjustment of freshness and deviation thresholds
     * @param maxPriceAge New maximum price age in seconds
     * @param priceDeviationThreshold New price deviation threshold in basis points
     */
    function updateConfiguration(uint256 maxPriceAge, uint256 priceDeviationThreshold) external;

    /**
     * @notice Emergency pause function
     * @dev Pauses all price feed operations
     */
    function pause() external;

    /**
     * @notice Unpause function
     * @dev Resumes price feed operations
     */
    function unpause() external;

    // Events for monitoring oracle health and configuration changes
    event PriceUpdated(int256 price, uint256 timestamp, uint80 roundId);
    event FallbackActivated(int256 fallbackPrice, uint256 timestamp);
    event FallbackDeactivated();
    event ConfigurationUpdated(uint256 maxPriceAge, uint256 priceDeviationThreshold);
    event StalePriceDetected(uint256 lastUpdate, uint256 maxAge);
    event AggregatorUpdated(address oldAggregator, address newAggregator);

    // Custom errors for gas efficiency and clarity
    error StalePriceData(uint256 lastUpdate, uint256 maxAge);
    error InvalidPriceData(int256 price);
    error PriceDeviationTooHigh(int256 currentPrice, int256 expectedPrice);
    error ChainlinkOracleError();
    error InvalidConfiguration(uint256 value);
}
