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
     * @notice Gets the number of decimals in the price feed
     * @dev Chainlink ETH/USD typically uses 8 decimals
     * @return Number of decimals
     */
    function getPriceDecimals() external pure returns (uint8);

    /**
     * @notice Checks if price data is fresh enough for use
     * @dev Prevents using stale data that could enable arbitrage attacks
     * @param maxAge Maximum acceptable age in seconds
     * @return Boolean indicating if data is fresh
     */
    function isDataFresh(uint256 maxAge) external view returns (bool);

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

    // Events for monitoring oracle health
    event PriceUpdated(int256 price, uint256 timestamp);
    event AggregatorUpdated(address oldAggregator, address newAggregator);
    event StaleDataWarning(uint256 lastUpdate, uint256 maxAge);
}
