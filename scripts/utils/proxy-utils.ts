// scripts/utils/proxy-utils.ts
import { ethers, upgrades } from "hardhat";
import { BaseContract } from "ethers";

export class ProxyDeploymentManager {
  
  /**
   * Deploy a contract using OpenZeppelin's transparent proxy pattern
   * This is the industry standard for upgradeable DeFi contracts
   */
  async deployTransparentProxy(
    contractName: string,
    constructorArgs: any[] = [],
    initializerArgs: any[] = []
  ): Promise<{ proxy: BaseContract; implementation: string }> {
    console.log(`📦 Deploying ${contractName} with Transparent Proxy...`);
    
    const ContractFactory = await ethers.getContractFactory(contractName);
    
    // Deploy proxy with initializer
    const proxy = await upgrades.deployProxy(
      ContractFactory,
      initializerArgs,
      {
        kind: 'transparent',
        constructorArgs: constructorArgs,
        initializer: 'initialize'
      }
    );
    
    await proxy.waitForDeployment();
    
    const proxyAddress = await proxy.getAddress();
    const implementationAddress = await upgrades.erc1967.getImplementationAddress(proxyAddress);
    
    console.log(`✅ ${contractName} Proxy deployed to: ${proxyAddress}`);
    console.log(`📋 Implementation address: ${implementationAddress}`);
    
    return {
      proxy,
      implementation: implementationAddress
    };
  }
  
  /**
   * Deploy using UUPS proxy pattern (more gas efficient)
   * Used by protocols like Aave V3 for gas optimization
   */
  async deployUUPSProxy(
    contractName: string,
    constructorArgs: any[] = [],
    initializerArgs: any[] = []
  ): Promise<{ proxy: BaseContract; implementation: string }> {
    console.log(`📦 Deploying ${contractName} with UUPS Proxy...`);
    
    const ContractFactory = await ethers.getContractFactory(contractName);
    
    const proxy = await upgrades.deployProxy(
      ContractFactory,
      initializerArgs,
      {
        kind: 'uups',
        constructorArgs: constructorArgs,
        initializer: 'initialize'
      }
    );
    
    await proxy.waitForDeployment();
    
    const proxyAddress = await proxy.getAddress();
    const implementationAddress = await upgrades.erc1967.getImplementationAddress(proxyAddress);
    
    console.log(`✅ ${contractName} UUPS Proxy deployed to: ${proxyAddress}`);
    console.log(`📋 Implementation address: ${implementationAddress}`);
    
    return {
      proxy,
      implementation: implementationAddress
    };
  }
  
  /**
   * Upgrade an existing proxy to a new implementation
   * Critical for DeFi protocols to fix bugs and add features
   */
  async upgradeProxy(
    proxyAddress: string,
    newContractName: string,
    constructorArgs: any[] = []
  ): Promise<{ proxy: BaseContract; newImplementation: string }> {
    console.log(`🔄 Upgrading proxy at ${proxyAddress} to ${newContractName}...`);
    
    const NewContractFactory = await ethers.getContractFactory(newContractName);
    
    const upgradedProxy = await upgrades.upgradeProxy(
      proxyAddress,
      NewContractFactory,
      { constructorArgs }
    );
    
    await upgradedProxy.waitForDeployment();
    
    const newImplementationAddress = await upgrades.erc1967.getImplementationAddress(proxyAddress);
    
    console.log(`✅ Proxy upgraded successfully`);
    console.log(`📋 New implementation address: ${newImplementationAddress}`);
    
    return {
      proxy: upgradedProxy,
      newImplementation: newImplementationAddress
    };
  }
  
  /**
   * Validate proxy upgrade compatibility
   * Prevents storage layout conflicts that could break the system
   */
  async validateUpgrade(
    proxyAddress: string,
    newContractName: string
  ): Promise<boolean> {
    try {
      console.log(`🔍 Validating upgrade compatibility for ${newContractName}...`);
      
      const NewContractFactory = await ethers.getContractFactory(newContractName);
      await upgrades.validateUpgrade(proxyAddress, NewContractFactory);
      
      console.log(`✅ Upgrade validation passed`);
      return true;
    } catch (error) {
      console.error(`❌ Upgrade validation failed:`, error);
      return false;
    }
  }
}
