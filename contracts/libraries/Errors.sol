// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title Errors
 * @dev Custom error definitions for the stablecoin system
 * @notice Using custom errors instead of require strings saves gas and provides better debugging
 * Each error includes relevant parameters for debugging and monitoring
 */
library Errors {
    // === Collateral Management Errors ===
    
    /**
     * @dev Thrown when user tries to mint more than their collateral allows
     * @param required Minimum collateral needed for the mint amount
     * @param provided Actual collateral balance of the user
     */
    error InsufficientCollateral(uint256 required, uint256 provided);

    /**
     * @dev Thrown when collateralization ratio falls below minimum
     * @param currentRatio User's current collateralization ratio (basis points)
     * @param minimumRatio Required minimum ratio (basis points)
     */
    error BelowMinimumCollateralization(uint256 currentRatio, uint256 minimumRatio);

    /**
     * @dev Thrown when user tries to withdraw collateral that would break min ratio
     * @param requestedAmount Amount user wants to withdraw
     * @param maxWithdrawable Maximum amount they can withdraw safely
     */
    error ExcessiveWithdrawal(uint256 requestedAmount, uint256 maxWithdrawable);

    /**
     * @dev Thrown when trying to redeem more stablecoin than user owns
     * @param requestedAmount Amount user wants to redeem
     * @param userBalance User's actual stablecoin balance
     */
    error InsufficientStablecoinBalance(uint256 requestedAmount, uint256 userBalance);

    /**
     * @dev Thrown when position is not eligible for liquidation
     * @param userRatio User's current collateralization ratio
     * @param liquidationThreshold Minimum ratio for liquidation eligibility
     */
    error PositionNotLiquidatable(uint256 userRatio, uint256 liquidationThreshold);

    // === Oracle Errors ===

    /**
     * @dev Thrown when oracle price data is too old to be reliable
     * @param lastUpdate Timestamp of last price update
     * @param maxAge Maximum acceptable age in seconds
     */
    error StaleOracleData(uint256 lastUpdate, uint256 maxAge);

    /**
     * @dev Thrown when oracle returns invalid price (negative or zero)
     * @param price The invalid price returned by oracle
     */
    error InvalidOraclePrice(int256 price);

    /**
     * @dev Thrown when oracle aggregator address is invalid
     * @param aggregator The invalid aggregator address
     */
    error InvalidAggregatorAddress(address aggregator);

    // === System State Errors ===

    /**
     * @dev Thrown when system-wide debt ceiling would be exceeded
     * @param requestedMint Amount of new stablecoin requested
     * @param availableCapacity Remaining capacity under debt ceiling
     */
    error ExceedsDebtCeiling(uint256 requestedMint, uint256 availableCapacity);

    /**
     * @dev Thrown when contract is paused and operation is not allowed
     */
    error SystemPaused();

    /**
     * @dev Thrown when trying to initialize an already initialized contract
     */
    error AlreadyInitialized();

    // === Input Validation Errors ===

    /**
     * @dev Thrown when function receives zero amount where positive amount expected
     */
    error ZeroAmount();

    /**
     * @dev Thrown when function receives zero address where valid address expected
     * @param parameterName Name of the parameter that was zero
     */
    error ZeroAddress(string parameterName);

    /**
     * @dev Thrown when array parameters have mismatched lengths
     * @param array1Length Length of first array
     * @param array2Length Length of second array
     */
    error ArrayLengthMismatch(uint256 array1Length, uint256 array2Length);

    // === Token Errors ===

    /**
     * @dev Thrown when trying to mint tokens to zero address
     */
    error MintToZeroAddress();

    /**
     * @dev Thrown when trying to burn more tokens than account has
     * @param account Account to burn from
     * @param requestedAmount Amount requested to burn
     * @param accountBalance Actual balance of the account
     */
    error BurnAmountExceedsBalance(address account, uint256 requestedAmount, uint256 accountBalance);

    // === Access Control Errors ===

    /**
     * @dev Thrown when caller lacks required role for operation
     * @param caller Address that attempted the operation
     * @param requiredRole Role that was required
     */
    error UnauthorizedRole(address caller, bytes32 requiredRole);

    /**
     * @dev Thrown when trying to renounce the last admin role
     */
    error CannotRenounceLastAdmin();
}
