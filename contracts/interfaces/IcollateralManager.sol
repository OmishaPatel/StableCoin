// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title ICollateralManager
 * @dev Core interface for collateral management in the stablecoin system
 * @notice Handles ETH deposits, stablecoin minting/redemption, and liquidations
 * This is the heart of the CDP (Collateralized Debt Position) system
 */
interface ICollateralManager {
    /**
     * @notice Deposits ETH as collateral for the caller
     * @dev Payable function - ETH amount is msg.value
     * Updates user's collateral balance and emits event for monitoring
     */
    function depositCollateral() external payable;

    /**
     * @notice Mints stablecoin tokens against deposited collateral
     * @dev Requires sufficient collateralization ratio (150% minimum)
     * @param amount Amount of stablecoin to mint (18 decimals)
     */
    function mintStablecoin(uint256 amount) external;

    /**
     * @notice Redeems stablecoin tokens for ETH collateral
     * @dev Burns stablecoin and releases proportional ETH
     * @param amount Amount of stablecoin to redeem (18 decimals)
     */
    function redeemStablecoin(uint256 amount) external;

    /**
     * @notice Withdraws excess ETH collateral
     * @dev Only allows withdrawal if collateralization ratio remains above minimum
     * @param amount Amount of ETH to withdraw (18 decimals)
     */
    function withdrawCollateral(uint256 amount) external;

    /**
     * @notice Liquidates an under-collateralized position
     * @dev Callable by anyone when position falls below minimum ratio
     * @param user Address of the position to liquidate
     */
    function liquidate(address user) external;

    /**
     * @notice Gets current collateralization ratio for a user
     * @dev Returns ratio as percentage with 4 decimal places (e.g., 15000 = 150.00%)
     * @param user Address to check
     * @return Collateralization ratio in basis points
     */
    function getCollateralizationRatio(address user) external view returns (uint256);

    /**
     * @notice Gets user's collateral balance
     * @param user Address to check
     * @return ETH collateral amount (18 decimals)
     */
    function getCollateralBalance(address user) external view returns (uint256);

    /**
     * @notice Gets user's stablecoin debt
     * @param user Address to check
     * @return Stablecoin debt amount (18 decimals)
     */
    function getStablecoinDebt(address user) external view returns (uint256);

    /**
     * @notice Gets maximum stablecoin amount user can mint
     * @param user Address to check
     * @return Maximum mintable amount (18 decimals)
     */
    function getMaxMintableAmount(address user) external view returns (uint256);

    /**
     * @notice Gets user's complete position (collateral and debt)
     * @param user Address to check
     * @return collateralAmount ETH collateral amount (18 decimals)
     * @return debtAmount Stablecoin debt amount (18 decimals)
     */
    function getUserPosition(address user) external view returns (uint256 collateralAmount, uint256 debtAmount);

    /**
     * @notice Check if a position is eligible for liquidation
     * @param user Address to check
     * @return True if position is liquidatable
     */
    function isLiquidatable(address user) external view returns (bool);

    /**
     * @notice Execute liquidation called by LiquidationEngine
     * @dev This function can only be called by the authorized liquidation engine
     * @param borrower Address of the borrower being liquidated
     * @param liquidator Address of the liquidator
     * @param debtAmount Amount of debt being repaid
     * @param collateralAmount Amount of collateral being seized
     */
    function executeLiquidation(
        address borrower,
        address liquidator,
        uint256 debtAmount,
        uint256 collateralAmount
    ) external;

    // Events for off-chain monitoring and analytics
    event CollateralDeposited(address indexed user, uint256 amount);
    event StablecoinMinted(address indexed user, uint256 amount);
    event StablecoinRedeemed(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event PositionLiquidated(address indexed user, address indexed liquidator, uint256 collateralLiquidated, uint256 debtCovered);
    event CollateralLiquidated(address indexed borrower, address indexed liquidator, uint256 debtAmount, uint256 collateralAmount);
}
