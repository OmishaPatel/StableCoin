
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title ILiquidationEngine
 * @dev Interface for the liquidation engine that handles under-collateralized positions
 * This follows the pattern used by protocols like Compound and Aave
 */
interface ILiquidationEngine {
    // Events for off-chain monitoring and analytics
    event LiquidationExecuted(
        address indexed liquidator,
        address indexed borrower,
        uint256 debtRepaid,
        uint256 collateralSeized,
        uint256 liquidationPenalty
    );
    
    event PartialLiquidation(
        address indexed borrower,
        uint256 remainingDebt,
        uint256 remainingCollateral
    );

    // Core liquidation functions
    function liquidate(address borrower, uint256 maxDebtToRepay) external;
    function isLiquidatable(address borrower) external view returns (bool);
    function calculateLiquidationAmount(address borrower) external view returns (uint256);
    function getLiquidationIncentive() external view returns (uint256);
    
    // Administrative functions
    function setLiquidationPenalty(uint256 newPenalty) external;
    function setLiquidatorIncentive(uint256 newIncentive) external;
    function setMaxLiquidationRatio(uint256 newRatio) external;
}
