import { ethers } from "hardhat";

export interface DeploymentConfig {
  // System Parameters
  minCollateralizationRatio: bigint;
  liquidationPenalty: bigint;
  maxDebtCeiling: bigint;
  priceUpdateThreshold: bigint;
  
  // Oracle Configuration
  chainlinkEthUsdFeed: string;
  oracleHeartbeat: number;
  priceDeviationThreshold: number;
  
  // Token Configuration
  tokenName: string;
  tokenSymbol: string;
  
  // Access Control
  adminAddress: string;
  emergencyAddress: string;
  liquidatorAddress: string;
}

export const getDeploymentConfig = async (networkName: string): Promise<DeploymentConfig> => {
  const [deployer] = await ethers.getSigners();
  
  const configs: Record<string, DeploymentConfig> = {
    hardhat: {
      minCollateralizationRatio: ethers.parseEther("1.5"), // 150%
      liquidationPenalty: ethers.parseEther("0.1"), // 10%
      maxDebtCeiling: ethers.parseEther("1000000"), // 1M USDS
      priceUpdateThreshold: ethers.parseEther("0.05"), // 5%
      chainlinkEthUsdFeed: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419", // Mainnet ETH/USD
      oracleHeartbeat: 3600, // 1 hour
      priceDeviationThreshold: 500, // 5% in basis points
      tokenName: "USD Stablecoin",
      tokenSymbol: "USDS",
      adminAddress: deployer.address,
      emergencyAddress: deployer.address,
      liquidatorAddress: deployer.address,
    },
    localhost: {
      // Same as hardhat for local testing
      minCollateralizationRatio: ethers.parseEther("1.5"),
      liquidationPenalty: ethers.parseEther("0.1"),
      maxDebtCeiling: ethers.parseEther("1000000"),
      priceUpdateThreshold: ethers.parseEther("0.05"),
      chainlinkEthUsdFeed: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
      oracleHeartbeat: 3600,
      priceDeviationThreshold: 500, // 5% in basis points
      tokenName: "USD Stablecoin",
      tokenSymbol: "USDS",
      adminAddress: deployer.address,
      emergencyAddress: deployer.address,
      liquidatorAddress: deployer.address,
    },
    sepolia: {
      minCollateralizationRatio: ethers.parseEther("1.5"),
      liquidationPenalty: ethers.parseEther("0.1"),
      maxDebtCeiling: ethers.parseEther("100000"), // Lower ceiling for testnet
      priceUpdateThreshold: ethers.parseEther("0.05"),
      chainlinkEthUsdFeed: "0x694AA1769357215DE4FAC081bf1f309aDC325306", // Sepolia ETH/USD
      oracleHeartbeat: 3600,
      priceDeviationThreshold: 500, // 5% in basis points
      tokenName: "USD Stablecoin Testnet",
      tokenSymbol: "tUSDS",
      adminAddress: deployer.address,
      emergencyAddress: deployer.address,
      liquidatorAddress: deployer.address,
    },
  };
  
  return configs[networkName] || configs.hardhat;
};

export interface DeploymentResult {
  network: string;
  timestamp: string;
  deployer: string;
  gasUsed: bigint;
  contracts: {
    [contractName: string]: {
      address: string;
      implementation?: string; // For proxy contracts
      transactionHash: string;
      blockNumber: number;
      gasUsed: bigint;
    };
  };
  config: DeploymentConfig;
  verification: {
    [contractName: string]: boolean;
  };
}