
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "./interfaces/ICollateralManager.sol";
import "./interfaces/IPriceOracle.sol";
import "./interfaces/IStablecoinToken.sol";

/**
 * @title CollateralManager
 * @dev Manages user collateral positions and stablecoin minting in the DeFi protocol
 * 
 * Key DeFi Concepts Implemented:
 * - Collateralized Debt Positions (CDPs)
 * - Over-collateralization for stability
 * - Real-time price feed integration
 * - Reentrancy protection for fund safety
 */
contract CollateralManager is ICollateralManager, ReentrancyGuard, AccessControl, Pausable {
    // Role definitions for access control
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant LIQUIDATOR_ROLE = keccak256("LIQUIDATOR_ROLE");
    
    // Core system contracts
    IPriceOracle public immutable priceOracle;
    IStablecoinToken public immutable stablecoinToken;
    
    // System parameters (using basis points for precision)
    uint256 public minCollateralizationRatio = 15000; // 150% (15000 basis points)
    uint256 private constant BASIS_POINTS = 10000; // 100% = 10000 basis points
    uint256 private constant PRICE_PRECISION = 1e8; // Chainlink price precision
    
    // User position tracking
    struct UserPosition {
        uint256 collateralAmount;    // ETH deposited (in wei)
        uint256 stablecoinDebt;      // Stablecoin tokens minted (in wei)
        uint256 lastUpdateBlock;     // Block number of last update
    }
    
    mapping(address => UserPosition) public userPositions;
    
    // System-wide metrics
    uint256 public totalCollateral;
    uint256 public totalDebt;
    
    // Custom errors for gas efficiency and clarity
    error InsufficientCollateral(uint256 required, uint256 provided);
    error BelowMinimumCollateralization(uint256 current, uint256 minimum);
    error InvalidAmount();
    error NoCollateralDeposited();
    error NoDebtToRedeem();
    error StaleOracleData();
    error InsufficientDebt();
    error PositionHealthy();
    
    /**
     * @dev Constructor sets up the contract with required dependencies
     * @param _priceOracle Address of the price oracle contract
     * @param _stablecoinToken Address of the stablecoin token contract
     */
    constructor(
        address _priceOracle,
        address _stablecoinToken
    ) {
        require(_priceOracle != address(0), "Invalid oracle address");
        require(_stablecoinToken != address(0), "Invalid token address");
        
        priceOracle = IPriceOracle(_priceOracle);
        stablecoinToken = IStablecoinToken(_stablecoinToken);
        
        // Set up access control
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(ADMIN_ROLE, msg.sender);
    }
    
    /**
     * @notice Deposits ETH as collateral for the caller
     * @dev Payable function - ETH amount is msg.value
     */
    function depositCollateral() 
        external 
        payable 
        nonReentrant 
        whenNotPaused 
    {
        if (msg.value == 0) {
            revert InvalidAmount();
        }
        
        UserPosition storage position = userPositions[msg.sender];
        
        // Update user's collateral balance
        position.collateralAmount += msg.value;
        position.lastUpdateBlock = block.number;
        
        // Update system totals
        totalCollateral += msg.value;
        
        emit CollateralDeposited(msg.sender, msg.value);
    }
    
    /**
     * @notice Mints stablecoin tokens against deposited collateral
     * @param amount Amount of stablecoin to mint (18 decimals)
     */
    function mintStablecoin(uint256 amount) 
        external 
        nonReentrant 
        whenNotPaused 
    {
        if (amount == 0) {
            revert InvalidAmount();
        }
        
        UserPosition storage position = userPositions[msg.sender];
        
        if (position.collateralAmount == 0) {
            revert NoCollateralDeposited();
        }
        
        // Calculate maximum mintable amount based on collateral
        uint256 maxMintable = getMaxMintableAmount(msg.sender);
        if (amount > maxMintable) {
            revert InsufficientCollateral(amount, maxMintable);
        }
        
        // Update user's debt
        position.stablecoinDebt += amount;
        position.lastUpdateBlock = block.number;
        
        // Update system totals
        totalDebt += amount;
        
        // Mint stablecoins to user
        stablecoinToken.mint(msg.sender, amount);
        
        emit StablecoinMinted(msg.sender, amount);
    }
    
    /**
     * @notice Redeems stablecoin tokens for ETH collateral
     * @param amount Amount of stablecoin to redeem (18 decimals)
     */
    function redeemStablecoin(uint256 amount) 
        external 
        nonReentrant 
        whenNotPaused 
    {
        if (amount == 0) {
            revert InvalidAmount();
        }
        
        UserPosition storage position = userPositions[msg.sender];
        
        if (position.stablecoinDebt == 0) {
            revert NoDebtToRedeem();
        }
        
        if (amount > position.stablecoinDebt) {
            revert InsufficientDebt();
        }
        
        // Calculate ETH to return (amount of stablecoin / current ETH price)
        (int256 price, uint256 updatedAt) = priceOracle.getLatestPrice();
        
        if (block.timestamp - updatedAt > 3600 || price <= 0) {
            revert StaleOracleData();
        }
        
        // ETH to return = (stablecoin amount * price precision) / ETH price
        uint256 ethToReturn = (amount * PRICE_PRECISION) / uint256(price);
        
        // Ensure we don't return more ETH than user has as collateral
        if (ethToReturn > position.collateralAmount) {
            ethToReturn = position.collateralAmount;
        }
        
        // Update user position
        position.stablecoinDebt -= amount;
        position.collateralAmount -= ethToReturn;
        position.lastUpdateBlock = block.number;
        
        // Update system totals
        totalDebt -= amount;
        totalCollateral -= ethToReturn;
        
        // Burn stablecoins from user
        stablecoinToken.burnFrom(msg.sender, amount);
        
        // Return ETH to user
        (bool success, ) = msg.sender.call{value: ethToReturn}("");
        require(success, "ETH transfer failed");
        
        emit StablecoinRedeemed(msg.sender, amount);
    }
    
    /**
     * @notice Withdraws excess ETH collateral
     * @param amount Amount of ETH to withdraw (18 decimals)
     */
    function withdrawCollateral(uint256 amount) 
        external 
        nonReentrant 
        whenNotPaused 
    {
        if (amount == 0) {
            revert InvalidAmount();
        }
        
        UserPosition storage position = userPositions[msg.sender];
        
        if (amount > position.collateralAmount) {
            revert InsufficientCollateral(amount, position.collateralAmount);
        }
        
        // Check if withdrawal would put position below minimum ratio
        if (position.stablecoinDebt > 0) {
            uint256 newCollateralAmount = position.collateralAmount - amount;
            
            // Calculate new ratio with reduced collateral
            (int256 price, uint256 updatedAt) = priceOracle.getLatestPrice();
            
            if (block.timestamp - updatedAt > 3600 || price <= 0) {
                revert StaleOracleData();
            }
            
            uint256 newCollateralValueUSD = (newCollateralAmount * uint256(price)) / PRICE_PRECISION;
            uint256 newRatio = (newCollateralValueUSD * BASIS_POINTS) / position.stablecoinDebt;
            
            if (newRatio < minCollateralizationRatio) {
                revert BelowMinimumCollateralization(newRatio, minCollateralizationRatio);
            }
        }
        
        // Update user position
        position.collateralAmount -= amount;
        position.lastUpdateBlock = block.number;
        
        // Update system totals
        totalCollateral -= amount;
        
        // Transfer ETH to user
        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "ETH transfer failed");
        
        emit CollateralWithdrawn(msg.sender, amount);
    }
    
    /**
     * @notice Liquidates an under-collateralized position
     * @param user Address of the position to liquidate
     */
    function liquidate(address user) 
        external 
        nonReentrant 
        whenNotPaused 
    {
        UserPosition storage position = userPositions[user];
        
        if (position.stablecoinDebt == 0) {
            revert NoDebtToRedeem();
        }
        
        // Check if position is actually under-collateralized
        uint256 currentRatio = getCollateralizationRatio(user);
        if (currentRatio >= minCollateralizationRatio) {
            revert PositionHealthy();
        }
        
        // For now, liquidate the entire position (in production, partial liquidation is common)
        uint256 debtToLiquidate = position.stablecoinDebt;
        uint256 collateralToLiquidate = position.collateralAmount;
        
        // Clear user position
        position.stablecoinDebt = 0;
        position.collateralAmount = 0;
        position.lastUpdateBlock = block.number;
        
        // Update system totals
        totalDebt -= debtToLiquidate;
        totalCollateral -= collateralToLiquidate;
        
        // Liquidator pays off the debt
        stablecoinToken.burnFrom(msg.sender, debtToLiquidate);
        
        // Liquidator receives the collateral
        (bool success, ) = msg.sender.call{value: collateralToLiquidate}("");
        require(success, "ETH transfer failed");
        
        emit PositionLiquidated(user, msg.sender, collateralToLiquidate, debtToLiquidate);
    }
    
    /**
     * @notice Gets current collateralization ratio for a user
     * @param user Address to check
     * @return Collateralization ratio in basis points
     */
    function getCollateralizationRatio(address user) 
        public 
        view 
        returns (uint256) 
    {
        UserPosition memory position = userPositions[user];
        
        if (position.stablecoinDebt == 0) {
            return type(uint256).max; // Infinite ratio when no debt
        }
        
        // Get current ETH price from oracle
        (int256 price, uint256 updatedAt) = priceOracle.getLatestPrice();
        
        // Validate price data freshness (within 1 hour)
        if (block.timestamp - updatedAt > 3600) {
            revert StaleOracleData();
        }
        
        require(price > 0, "Invalid price data");
        
        // Calculate collateral value in USD
        uint256 collateralValueUSD = (position.collateralAmount * uint256(price)) / PRICE_PRECISION;
        
        // Calculate ratio: (collateralValueUSD / debtValueUSD) * BASIS_POINTS
        return (collateralValueUSD * BASIS_POINTS) / position.stablecoinDebt;
    }
    
    /**
     * @notice Gets user's collateral balance
     * @param user Address to check
     * @return ETH collateral amount (18 decimals)
     */
    function getCollateralBalance(address user) 
        external 
        view 
        returns (uint256) 
    {
        return userPositions[user].collateralAmount;
    }
    
    /**
     * @notice Gets user's stablecoin debt
     * @param user Address to check
     * @return Stablecoin debt amount (18 decimals)
     */
    function getStablecoinDebt(address user) 
        external 
        view 
        returns (uint256) 
    {
        return userPositions[user].stablecoinDebt;
    }
    
    /**
     * @notice Gets maximum stablecoin amount user can mint
     * @param user Address to check
     * @return Maximum mintable amount (18 decimals)
     */
    function getMaxMintableAmount(address user) 
        public 
        view 
        returns (uint256) 
    {
        UserPosition memory position = userPositions[user];
        
        if (position.collateralAmount == 0) {
            return 0;
        }
        
        // Get current ETH price
        try priceOracle.getLatestPrice() returns (int256 price, uint256 updatedAt) {
            if (price <= 0) {
            revert StaleOracleData();
            }

        
             // Calculate total collateral value in USD
            uint256 collateralValueUSD = (position.collateralAmount * uint256(price)) / PRICE_PRECISION;
        
            // Calculate maximum debt allowed (collateral value / min ratio)
             uint256 maxDebtAllowed = (collateralValueUSD * BASIS_POINTS) / minCollateralizationRatio;
        
            // Subtract existing debt to get remaining mintable amount
            if (maxDebtAllowed > position.stablecoinDebt) {
                return maxDebtAllowed - position.stablecoinDebt;
            } else {
            return 0;
        }
    } catch {
        revert StaleOracleData();
    
    }
    }

    /**
     * @notice Gets user's complete position (collateral and debt)
     * @param user Address to check
     * @return collateralAmount ETH collateral amount (18 decimals)
     * @return debtAmount Stablecoin debt amount (18 decimals)
     */
    function getUserPosition(address user) 
        external 
        view 
        returns (uint256 collateralAmount, uint256 debtAmount) 
    {
        UserPosition memory position = userPositions[user];
        return (position.collateralAmount, position.stablecoinDebt);
    }
    
    /**
     * @dev Sets the minimum collateralization ratio (admin only)
     * @param newRatio New minimum ratio in basis points
     */
    function setMinCollateralizationRatio(uint256 newRatio) 
        external 
        onlyRole(ADMIN_ROLE) 
    {
        require(newRatio >= 11000, "Ratio too low"); // Minimum 110%
        require(newRatio <= 30000, "Ratio too high"); // Maximum 300%
        
        minCollateralizationRatio = newRatio;
    }
    
    /**
     * @dev Emergency pause function
     */
    function pause() external onlyRole(ADMIN_ROLE) {
        _pause();
    }
    
    /**
     * @dev Unpause function
     */
    function unpause() external onlyRole(ADMIN_ROLE) {
        _unpause();
    }


    /**
     * @notice Check if a position is eligible for liquidation
     * @param user Address to check
     * @return True if position is liquidatable
     */
    function isLiquidatable(address user) external view returns (bool) {
        uint256 ratio = getCollateralizationRatio(user);
        return ratio < minCollateralizationRatio;
    }

    /**
     * @dev Execute liquidation called by LiquidationEngine
     * This function can only be called by the authorized liquidation engine
     */
    function executeLiquidation(
        address borrower,
        address liquidator,
        uint256 debtAmount,
        uint256 collateralAmount
    ) external onlyRole(LIQUIDATOR_ROLE) nonReentrant {
        UserPosition storage position = userPositions[borrower];
        
        // Verify the borrower has sufficient debt and collateral
        require(position.stablecoinDebt >= debtAmount, "Insufficient debt");
        require(position.collateralAmount >= collateralAmount, "Insufficient collateral");
        
        // Update borrower's position
        position.stablecoinDebt -= debtAmount;
        position.collateralAmount -= collateralAmount;
        position.lastUpdateBlock = block.number;
        
        // Transfer collateral to liquidator
        (bool success, ) = payable(liquidator).call{value: collateralAmount}("");
        require(success, "Collateral transfer failed");
        
        // Update global state
        totalCollateral -= collateralAmount;
        totalDebt -= debtAmount;
        
        emit CollateralLiquidated(borrower, liquidator, debtAmount, collateralAmount);
    }

}
