// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title StablecoinToken
 * @dev ERC-20 compliant stablecoin with controlled minting/burning and emergency pause
 * @notice This contract implements a USD-pegged stablecoin for the collateralized debt position system
 */
contract StablecoinToken is ERC20, ERC20Burnable, Pausable, AccessControl {
    // Role definitions for access control
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant BURNER_ROLE = keccak256("BURNER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    // Events for off-chain monitoring and analytics
    event TokensMinted(address indexed to, uint256 amount, address indexed minter);
    event TokensBurned(address indexed from, uint256 amount, address indexed burner);
    event EmergencyPause(address indexed pauser);
    event EmergencyUnpause(address indexed pauser);

    // Custom errors for gas-efficient error handling (Solidity 0.8+)
    error UnauthorizedMinter(address caller);
    error UnauthorizedBurner(address caller);
    error UnauthorizedPauser(address caller);
    error MintToZeroAddress();
    error BurnFromZeroAddress();
    error MintAmountZero();
    error BurnAmountZero();
    error InsufficientBalance(uint256 balance, uint256 burnAmount);

    /**
     * @dev Constructor sets up the token with initial parameters and roles
     * @param name The name of the stablecoin token
     * @param symbol The symbol of the stablecoin token
     * @param admin The address that will have admin privileges
     */
    constructor(
        string memory name,
        string memory symbol,
        address admin
    ) ERC20(name, symbol) {
        // Grant admin role to the deployer initially
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        
        // Admin can grant other roles but doesn't automatically get them
        // This follows the principle of least privilege
    }

    /**
     * @dev Mints new stablecoin tokens to a specified address
     * @param to The address to receive the minted tokens
     * @param amount The amount of tokens to mint (in wei, 18 decimals)
     * @notice Only addresses with MINTER_ROLE can call this function
     * @notice This function is typically called by the CollateralManager contract
     */
    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) whenNotPaused {
        if (to == address(0)) revert MintToZeroAddress();
        if (amount == 0) revert MintAmountZero();

        _mint(to, amount);
        emit TokensMinted(to, amount, msg.sender);
    }

    /**
     * @dev Burns stablecoin tokens from a specified address (system function)
     * @param account The address to burn tokens from
     * @param amount The amount of tokens to burn (in wei, 18 decimals)
     * @notice Only addresses with BURNER_ROLE can call this function
     * @notice This function is typically called by the CollateralManager during redemption
     */
    function burnFrom(address account, uint256 amount) public override onlyRole(BURNER_ROLE) whenNotPaused {
        if (account == address(0)) revert BurnFromZeroAddress();
        if (amount == 0) revert BurnAmountZero();
        if (balanceOf(account) < amount) revert InsufficientBalance(balanceOf(account), amount);

        // Since caller has BURNER_ROLE, burn directly without allowance check
        _burn(account, amount);
        emit TokensBurned(account, amount, msg.sender);
    }

    /**
     * @dev Pauses all token transfers and minting/burning operations
     * @notice Only addresses with PAUSER_ROLE can call this function
     * @notice Used for emergency situations or system maintenance
     */
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
        emit EmergencyPause(msg.sender);
    }

    /**
     * @dev Unpauses all token transfers and minting/burning operations
     * @notice Only addresses with PAUSER_ROLE can call this function
     */
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
        emit EmergencyUnpause(msg.sender);
    }

    /**
     * @dev Override update function to respect pause state
     * @notice Transfers are blocked when the contract is paused
     */
    function _update(
        address from,
        address to,
        uint256 amount
    ) internal override whenNotPaused {
        super._update(from, to, amount);
    }

    /**
     * @dev Returns the number of decimals used for token amounts
     * @return The number of decimals (18 for compatibility with ETH)
     */
    function decimals() public pure override returns (uint8) {
        return 18; // Standard for most ERC-20 tokens and matches ETH
    }

    /**
     * @dev Check if an address has the minter role
     * @param account The address to check
     * @return True if the address has minter role
     */
    function isMinter(address account) external view returns (bool) {
        return hasRole(MINTER_ROLE, account);
    }

    /**
     * @dev Check if an address has the burner role
     * @param account The address to check
     * @return True if the address has burner role
     */
    function isBurner(address account) external view returns (bool) {
        return hasRole(BURNER_ROLE, account);
    }

    /**
     * @dev Check if an address has the pauser role
     * @param account The address to check
     * @return True if the address has pauser role
     */
    function isPauser(address account) external view returns (bool) {
        return hasRole(PAUSER_ROLE, account);
    }
}
