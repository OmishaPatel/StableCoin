// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/security/Pausable.sol";

/**
 * @title BaseAccessControl
 * @dev Base contract providing role-based access control for the stablecoin system
 * @notice Extends OpenZeppelin's AccessControl with DeFi-specific roles and emergency controls
 * 
 * Role Hierarchy:
 * - DEFAULT_ADMIN_ROLE: Can grant/revoke all roles, upgrade contracts
 * - MINTER_ROLE: Can mint stablecoin tokens (CollateralManager)
 * - BURNER_ROLE: Can burn stablecoin tokens (CollateralManager)
 * - LIQUIDATOR_ROLE: Can perform liquidations
 * - ORACLE_UPDATER_ROLE: Can update oracle parameters
 * - PAUSER_ROLE: Can pause system in emergencies
 */
contract BaseAccessControl is AccessControl, Pausable {
    // Role definitions using keccak256 for gas efficiency
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant BURNER_ROLE = keccak256("BURNER_ROLE");
    bytes32 public constant LIQUIDATOR_ROLE = keccak256("LIQUIDATOR_ROLE");
    bytes32 public constant ORACLE_UPDATER_ROLE = keccak256("ORACLE_UPDATER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    /**
     * @dev Constructor sets up initial admin
     * @param admin Address to receive DEFAULT_ADMIN_ROLE
     */
    constructor(address admin) {
        require(admin != address(0), "Admin cannot be zero address");
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        
        // Admin can also pause in emergencies
        _grantRole(PAUSER_ROLE, admin);
    }

    /**
     * @notice Pauses all contract operations
     * @dev Only callable by PAUSER_ROLE
     * Used in emergencies to prevent further interactions
     */
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /**
     * @notice Unpauses contract operations
     * @dev Only callable by PAUSER_ROLE
     */
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    /**
     * @dev Modifier to check if contract is not paused
     * Used by all state-changing functions
     */
    modifier whenNotPausedAndAuthorized() {
        require(!paused(), "Contract is paused");
        _;
    }

    /**
     * @notice Batch grant roles for efficient setup
     * @dev Only callable by admin
     * @param roles Array of role identifiers
     * @param accounts Array of addresses to grant roles to
     */
    function batchGrantRoles(bytes32[] calldata roles, address[] calldata accounts) 
        external 
        onlyRole(DEFAULT_ADMIN_ROLE) 
    {
        require(roles.length == accounts.length, "Arrays length mismatch");
        
        for (uint256 i = 0; i < roles.length; i++) {
            _grantRole(roles[i], accounts[i]);
        }
    }

    /**
     * @notice Emergency function to revoke all roles from an address
     * @dev Only callable by admin, used if a key is compromised
     * @param account Address to revoke all roles from
     */
    function emergencyRevokeAllRoles(address account) 
        external 
        onlyRole(DEFAULT_ADMIN_ROLE) 
    {
        // Revoke all defined roles
        _revokeRole(MINTER_ROLE, account);
        _revokeRole(BURNER_ROLE, account);
        _revokeRole(LIQUIDATOR_ROLE, account);
        _revokeRole(ORACLE_UPDATER_ROLE, account);
        _revokeRole(PAUSER_ROLE, account);
        
        emit EmergencyRoleRevocation(account);
    }

    // Events for monitoring access control changes
    event EmergencyRoleRevocation(address indexed account);
}
