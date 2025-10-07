import { ethers } from 'ethers';
import { config } from './index';


export class BlockchainConfig {
  private static provider: ethers.JsonRpcProvider;
  private static signer: ethers.Wallet;

  public static getProvider(): ethers.JsonRpcProvider {
    if (!BlockchainConfig.provider) {
      // Use different RPC endpoints for different networks
      const rpcUrl = config.blockchain.rpcUrl;
      BlockchainConfig.provider = new ethers.JsonRpcProvider(rpcUrl);

      // Set up provider event listeners for connection monitoring
      BlockchainConfig.provider.on('error', (error) => {
        console.error('Blockchain provider error:', error);
      });
    }

    return BlockchainConfig.provider;
  }

  public static getSigner(): ethers.Wallet {
    if (!BlockchainConfig.signer) {
      const provider = BlockchainConfig.getProvider();
      BlockchainConfig.signer = new ethers.Wallet(config.blockchain.privateKey, provider);
    }

    return BlockchainConfig.signer;
  }

  // Get contract instances with proper typing
  public static getContract(address: string, abi: any): ethers.Contract {
    const signer = BlockchainConfig.getSigner();
    return new ethers.Contract(address, abi, signer);
  }
}
