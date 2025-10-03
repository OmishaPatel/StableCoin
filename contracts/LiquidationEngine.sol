// contracts/LiquidationEngine.sol
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "./interfaces/ILiquidationEngine.sol";
import "./interfaces/ICollateralManager.sol";
import "./interfaces/IStablecoinToken.sol";
import "./interfaces/IPriceOracle.sol";

/**
 * @title LiquidationEngine
 * @dev Handles liquidation of under-collateralized positions
 * 
 * Key Design Principles:
 * 1. Partial liquidations to minimize impact on borrowers
 * 2. Incentive alignment for liquidators
 * 3. Gas-efficient execution
 * 4. MEV protection through proper ordering
 */
contract LiquidationEngine is ILiquidationEngine, AccessControl, ReentrancyGuard, Pausable {
    // Role definitions following OpenZeppelin patterns
    bytes32 public constant LIQUIDATOR_ROLE = keccak256("LIQUIDATOR_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    
    // Core protocol contracts
    ICollateralManager public immutable collateralManager;
    IStablecoinToken public immutable stablecoinToken;
    IPriceOracle public immutable priceOracle;
    
    // Liquidation parameters (basis points for precision)
    uint256 public liquidationPenalty = 1000; // 10% penalty
    uint256 public liquidatorIncentive = 500;  // 5% incentive
    uint256 public maxLiquidationRatio = 5000; // Max 50% of debt in single liquidation
    
    // Constants for calculations
    uint256 private constant BASIS_POINTS = 10000;
    uint256 private constant LIQUIDATION_THRESHOLD = 15000; // 150% collateralization
    
    // Custom errors for gas efficiency
    error NotLiquidatable(address borrower, uint256 currentRatio);
    error InsufficientStablecoinBalance(uint256 required, uint256 available);
    error ExceedsMaxLiquidation(uint256 requested, uint256 maximum);
    error InvalidLiquidationAmount(uint256 amount);
    error LiquidationFailed(string reason);

    constructor(
        address _collateralManager,
        address _stablecoinToken,
        address _priceOracle,
        address _admin
    ) {
        collateralManager = ICollateralManager(_collateralManager);
        stablecoinToken = IStablecoinToken(_stablecoinToken);
        priceOracle = IPriceOracle(_priceOracle);
        
        // Set up access control
        _grantRole(DEFAULT_ADMIN_ROLE, _admin);
        _grantRole(ADMIN_ROLE, _admin);
        _grantRole(LIQUIDATOR_ROLE, _admin); // Admin can liquidate initially
    }

    /**
     * @dev Main liquidation function with partial liquidation support
     * @param borrower Address of the borrower to liquidate
     * @param maxDebtToRepay Maximum debt amount the liquidator wants to repay
     * 
     * This function implements the core liquidation logic used by major DeFi protocols:
     * 1. Verify the position is liquidatable
     * 2. Calculate optimal liquidation amount
     * 3. Transfer stablecoins from liquidator
     * 4. Seize collateral with penalty
     * 5. Update borrower's position
     */
    function liquidate(address borrower, uint256 maxDebtToRepay) 
        external 
        override 
        nonReentrant 
        whenNotPaused 
        onlyRole(LIQUIDATOR_ROLE) 
    {
        // Verify liquidation is valid
        if (!isLiquidatable(borrower)) {
            uint256 currentRatio = collateralManager.getCollateralizationRatio(borrower);
            revert NotLiquidatable(borrower, currentRatio);
        }
        
        // Get borrower's current position
        (uint256 collateralAmount, uint256 debtAmount) = collateralManager.getUserPosition(borrower);
        
        // Calculate actual liquidation amount (respects partial liquidation limits)
        uint256 liquidationAmount = _calculateActualLiquidationAmount(
            debtAmount, 
            maxDebtToRepay
        );
        
        if (liquidationAmount == 0) {
            revert InvalidLiquidationAmount(liquidationAmount);
        }
        
        // Verify liquidator has sufficient stablecoins
        uint256 liquidatorBalance = stablecoinToken.balanceOf(msg.sender);
        if (liquidatorBalance < liquidationAmount) {
            revert InsufficientStablecoinBalance(liquidationAmount, liquidatorBalance);
        }
        
        // Calculate collateral to seize (includes liquidator incentive)
        uint256 collateralToSeize = _calculateCollateralSeizure(liquidationAmount);
        
        // Execute the liquidation
        _executeLiquidation(
            borrower,
            msg.sender,
            liquidationAmount,
            collateralToSeize
        );
        
        // Emit events for off-chain monitoring
        emit LiquidationExecuted(
            msg.sender,
            borrower,
            liquidationAmount,
            collateralToSeize,
            liquidationPenalty
        );
        
        // Check if this was a partial liquidation
        uint256 remainingDebt = debtAmount - liquidationAmount;
        if (remainingDebt > 0) {
            emit PartialLiquidation(
                borrower,
                remainingDebt,
                collateralAmount - collateralToSeize
            );
        }
    }

    /**
     * @dev Check if a borrower's position is eligible for liquidation
     * @param borrower Address to check
     * @return bool True if liquidatable
     */
    function isLiquidatable(address borrower) public view override returns (bool) {
        uint256 collateralizationRatio = collateralManager.getCollateralizationRatio(borrower);
        return collateralizationRatio < LIQUIDATION_THRESHOLD;
    }

    /**
     * @dev Calculate the maximum amount that can be liquidated for a borrower
     * @param borrower Address of the borrower
     * @return uint256 Maximum liquidatable debt amount
     */
    function calculateLiquidationAmount(address borrower) 
        external 
        view 
        override 
        returns (uint256) 
    {
        (, uint256 debtAmount) = collateralManager.getUserPosition(borrower);
        return (debtAmount * maxLiquidationRatio) / BASIS_POINTS;
    }

    /**
     * @dev Get the current liquidator incentive percentage
     * @return uint256 Incentive in basis points
     */
    function getLiquidationIncentive() external view override returns (uint256) {
        return liquidatorIncentive;
    }

    /**
     * @dev Internal function to calculate actual liquidation amount
     * Implements partial liquidation logic to minimize borrower impact
     */
    function _calculateActualLiquidationAmount(
        uint256 totalDebt,
        uint256 maxRequested
    ) internal view returns (uint256) {
        // Calculate maximum allowed liquidation (partial liquidation limit)
        uint256 maxAllowed = (totalDebt * maxLiquidationRatio) / BASIS_POINTS;
        
        // Return the minimum of requested and allowed amounts
        return maxRequested < maxAllowed ? maxRequested : maxAllowed;
    }

    /**
     * @dev Calculate collateral to seize based on debt repaid
     * Includes liquidation penalty and liquidator incentive
     */
    function _calculateCollateralSeizure(uint256 debtRepaid) 
        internal 
        view 
        returns (uint256) 
    {
        // Get current ETH price from oracle
        (int256 price, uint256 timestamp) = priceOracle.getLatestPrice();
        require(price > 0, "Invalid price data");
        
        // Ensure price data is fresh (within 1 hour)
        require(block.timestamp - timestamp < 3600, "Stale price data");
        
        // Calculate base collateral value equivalent to debt
        // debtRepaid is in 18 decimals, price is in 8 decimals
        // baseCollateral = debtRepaid / (price / 1e8) = (debtRepaid * 1e8) / price
        uint256 baseCollateral = (debtRepaid * 1e8) / uint256(price);
        
        // Add liquidation penalty (paid by borrower)
        uint256 penaltyAmount = (baseCollateral * liquidationPenalty) / BASIS_POINTS;
        
        // Add liquidator incentive (discount for liquidator)
        uint256 incentiveAmount = (baseCollateral * liquidatorIncentive) / BASIS_POINTS;
        
        return baseCollateral + penaltyAmount + incentiveAmount;
    }

    /**
     * @dev Execute the actual liquidation by transferring tokens and updating positions
     * This is the critical function that must be atomic and secure
     */
    function _executeLiquidation(
        address borrower,
        address liquidator,
        uint256 debtAmount,
        uint256 collateralAmount
    ) internal {
        // Burn stablecoins directly from liquidator to reduce total supply
        stablecoinToken.burnFrom(liquidator, debtAmount);
        
        // Transfer collateral from CollateralManager to liquidator
        // This requires the CollateralManager to have a liquidation function
        collateralManager.executeLiquidation(borrower, liquidator, debtAmount, collateralAmount);
    }

    // Administrative functions for protocol governance
    function setLiquidationPenalty(uint256 newPenalty) 
        external 
        override 
        onlyRole(ADMIN_ROLE) 
    {
        require(newPenalty <= 2000, "Penalty too high"); // Max 20%
        liquidationPenalty = newPenalty;
    }

    function setLiquidatorIncentive(uint256 newIncentive) 
        external 
        override 
        onlyRole(ADMIN_ROLE) 
    {
        require(newIncentive <= 1000, "Incentive too high"); // Max 10%
        liquidatorIncentive = newIncentive;
    }

    function setMaxLiquidationRatio(uint256 newRatio) 
        external 
        override 
        onlyRole(ADMIN_ROLE) 
    {
        require(newRatio <= 10000, "Ratio too high"); // Max 100%
        require(newRatio >= 1000, "Ratio too low");   // Min 10%
        maxLiquidationRatio = newRatio;
    }

    // Emergency functions
    function pause() external onlyRole(ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(ADMIN_ROLE) {
        _unpause();
    }

    // Grant liquidator role to external keepers
    function grantLiquidatorRole(address liquidator) external onlyRole(ADMIN_ROLE) {
        _grantRole(LIQUIDATOR_ROLE, liquidator);
    }
}
