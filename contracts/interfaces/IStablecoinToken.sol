// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title IStablecoinToken
 * @dev Interface for the stablecoin token contract
 * @notice This interface extends ERC20 with controlled minting/burning capabilities
 * Essential for DeFi protocols where token supply must be managed by collateral contracts
 */
interface IStablecoinToken is IERC20 {
    /**
     * @notice Mints new stablecoin tokens to specified address
     * @dev Only callable by authorized minter (CollateralManager)
     * @param to Address to receive minted tokens
     * @param amount Amount of tokens to mint (18 decimals)
     */
    function mint(address to, uint256 amount) external;

    /**
     * @notice Burns stablecoin tokens from specified address
     * @dev Only callable by authorized burner (CollateralManager)
     * @param account Address to burn tokens from
     * @param amount Amount of tokens to burn (18 decimals)
     */
    function burnFrom(address account, uint256 amount) external;

    /**
     * @notice Pauses all token transfers (emergency function)
     * @dev Only callable by admin role
     */
    function pause() external;

    /**
     * @notice Unpauses token transfers
     * @dev Only callable by admin role
     */
    function unpause() external;

    /**
     * @notice Returns whether the contract is paused
     * @return Boolean indicating pause status
     */
    function paused() external view returns (bool);

    // Events for off-chain monitoring
    event Mint(address indexed to, uint256 amount);
    event Burn(address indexed from, uint256 amount);
}
