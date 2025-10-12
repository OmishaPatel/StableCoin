// backend/src/services/TransactionService.ts
import { ethers } from 'ethers';
import { OracleService } from './OracleService';
import { DatabaseService } from './DatabaseService';
import { logger } from '../middleware/logger';

interface TransactionRequest {
  to: string;
  data: string;
  value?: string;
  gasLimit?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
}

interface TransactionStatus {
  hash: string;
  status: 'pending' | 'confirmed' | 'failed';
  blockNumber?: number;
  gasUsed?: string;
  effectiveGasPrice?: string;
  confirmations: number;
  timestamp: number;
}

export class TransactionService {
  private provider: ethers.Provider;
  private wallet: ethers.Wallet;
  private oracleService: OracleService;
  private dbService: DatabaseService;

  
  // Transaction retry configuration
  private readonly MAX_RETRIES = 3;
  private readonly RETRY_DELAY = 5000; // 5 seconds
  private readonly CONFIRMATION_BLOCKS = 2;

  constructor(
    provider: ethers.Provider,
    privateKey: string,
    oracleService: OracleService,
    dbService: DatabaseService
  ) {
    this.provider = provider;
    this.wallet = new ethers.Wallet(privateKey, provider);
    this.oracleService = oracleService;
    this.dbService = dbService;

  }

  /**
   * Estimate gas for transaction using current ETH prices
   * Critical for user experience and cost optimization
   */
  async estimateTransactionCost(request: TransactionRequest): Promise<{
    gasLimit: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    estimatedCostETH: string;
    estimatedCostUSD: string;
  }> {
    try {
      // Get current ETH price for USD estimation
      const priceData = await this.oracleService.getCurrentPrice();
      const ethPriceUSD = parseFloat(priceData.price);

      // Estimate gas limit
      const gasLimit = await this.provider.estimateGas({
        to: request.to,
        data: request.data,
        value: request.value || '0'
      });

      // Get current gas prices (EIP-1559)
      const feeData = await this.provider.getFeeData();
      
      const maxFeePerGas = feeData.maxFeePerGas || ethers.parseUnits('20', 'gwei');
      const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas || ethers.parseUnits('2', 'gwei');

      // Calculate total cost
      const totalGasCost = gasLimit * maxFeePerGas;
      const costETH = ethers.formatEther(totalGasCost);
      const costUSD = (parseFloat(costETH) * ethPriceUSD).toFixed(2);

      logger.info(`Gas estimation: ${costETH} ETH ($${costUSD})`);

      return {
        gasLimit: gasLimit.toString(),
        maxFeePerGas: maxFeePerGas.toString(),
        maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
        estimatedCostETH: costETH,
        estimatedCostUSD: costUSD
      };
    } catch (error) {
      logger.error('Gas estimation failed', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Gas estimation failed: ${errorMessage}`);
    }
  }

  /**
   * Submit transaction with retry logic and status tracking
   * Handles network congestion and temporary failures
   */
  async submitTransaction(
    request: TransactionRequest,
    userAddress: string,
    transactionType: string
  ): Promise<string> {
    let attempt = 0;
    let lastError: Error = new Error('Unknown transaction error');

    while (attempt < this.MAX_RETRIES) {
      try {
        // Validate transaction before submission
        await this.validateTransaction(request, userAddress, transactionType);

        // Get fresh nonce to prevent conflicts
        const nonce = await this.provider.getTransactionCount(this.wallet.address, 'pending');

        // Prepare transaction
        const tx = {
          to: request.to,
          data: request.data,
          value: request.value || '0',
          gasLimit: request.gasLimit,
          maxFeePerGas: request.maxFeePerGas,
          maxPriorityFeePerGas: request.maxPriorityFeePerGas,
          nonce
        };

        // Submit transaction
        const response = await this.wallet.sendTransaction(tx);
        
        // Store in database for tracking
        await this.dbService.storeTransaction({
          txHash: response.hash,
          userAddress,
          transactionType,
          amount: request.value || '0',
          status: 'pending',
          timestamp: new Date(),
          gasLimit: request.gasLimit,
          maxFeePerGas: request.maxFeePerGas
        });

        logger.info(`Transaction submitted: ${response.hash}`);
        
        // Start monitoring transaction status
        this.monitorTransaction(response.hash);
        
        return response.hash;

      } catch (error) {
        // Properly handle unknown error type
        lastError = error instanceof Error ? error : new Error(String(error));
        attempt++;
        
        logger.warn(`Transaction attempt ${attempt} failed:`, error);
        
        if (attempt < this.MAX_RETRIES) {
          await this.delay(this.RETRY_DELAY * attempt); // Exponential backoff
        }
      }
    }

    throw new Error(`Transaction failed after ${this.MAX_RETRIES} attempts: ${lastError.message}`);
  }

  /**
   * Validate transaction using real oracle prices
   * Prevents transactions that would fail due to price changes
   */
  private async validateTransaction(
    request: TransactionRequest,
    userAddress: string,
    transactionType: string
  ): Promise<void> {
    // Get current price for validation
    const priceData = await this.oracleService.getCurrentPrice();
    const currentPrice = parseFloat(priceData.price);

    // Validate based on transaction type
    switch (transactionType) {
      case 'mint':
        await this.validateMintTransaction(request, userAddress, currentPrice);
        break;
      case 'redeem':
        await this.validateRedeemTransaction(request, userAddress, currentPrice);
        break;
      case 'liquidate':
        await this.validateLiquidationTransaction(request, userAddress, currentPrice);
        break;
    }
  }

  /**
   * Validate mint transaction with current collateralization ratio
   */
  private async validateMintTransaction(
    request: TransactionRequest,
    userAddress: string,
    ethPrice: number
  ): Promise<void> {
    // Get user's current position
    const position = await this.dbService.getUserPosition(userAddress);
    
    // Calculate current collateralization ratio
    const collateralValueUSD = parseFloat(position.collateralAmount) * ethPrice;
    const totalDebtUSD = parseFloat(position.stablecoinDebt);
    
    // Extract mint amount from transaction data (simplified)
    const mintAmount = this.extractMintAmount(request.data);
    const newDebtUSD = totalDebtUSD + mintAmount;
    
    const newRatio = collateralValueUSD / newDebtUSD;
    const minRatio = 1.5; // 150% minimum
    
    if (newRatio < minRatio) {
      throw new Error(`Insufficient collateralization: ${newRatio.toFixed(2)} < ${minRatio}`);
    }
  }

  /**
   * Monitor transaction status and update database
   * Provides real-time status updates to users
   */
  private async monitorTransaction(txHash: string): Promise<void> {
    const checkStatus = async () => {
      try {
        const receipt = await this.provider.getTransactionReceipt(txHash);
        
        if (receipt) {
          const status = receipt.status === 1 ? 'confirmed' : 'failed';
          
          await this.dbService.updateTransactionStatus(txHash, {
            status,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed.toString(),
            effectiveGasPrice: receipt.gasPrice?.toString()
          });

          logger.info(`Transaction ${txHash} ${status} in block ${receipt.blockNumber}`);
          return;
        }

        // Transaction still pending, check again
        setTimeout(checkStatus, 10000); // Check every 10 seconds
        
      } catch (error) {
        logger.error(`Error monitoring transaction ${txHash}:`, error);
        setTimeout(checkStatus, 30000); // Retry in 30 seconds
      }
    };

    checkStatus();
  }

  /**
   * Get transaction status with confirmation count
   */
  async getTransactionStatus(txHash: string): Promise<TransactionStatus> {
    try {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      const currentBlock = await this.provider.getBlockNumber();
      
      if (!receipt) {
        return {
          hash: txHash,
          status: 'pending',
          confirmations: 0,
          timestamp: Date.now()
        };
      }

      const confirmations = currentBlock - receipt.blockNumber;
      const status = receipt.status === 1 ? 'confirmed' : 'failed';

      return {
        hash: txHash,
        status,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPrice: receipt.gasPrice?.toString(),
        confirmations,
        timestamp: Date.now()
      };
    } catch (error) {
      logger.error(`Error getting transaction status for ${txHash}:`, error);
      throw error;
    }
  }
private async validateRedeemTransaction(
  request: TransactionRequest,
  userAddress: string,
  ethPrice: number
): Promise<void> {
  // Get user's current position
  const position = await this.dbService.getUserPosition(userAddress);
  
  if (!position) {
    throw new Error('User has no position to redeem from');
  }

  // Extract redeem amount from transaction data
  const redeemAmount = this.extractRedeemAmount(request.data);
  const currentDebt = parseFloat(position.stablecoin_debt || '0');
  
  // Validate user has enough debt to redeem
  if (redeemAmount > currentDebt) {
    throw new Error(`Insufficient debt to redeem: trying to redeem ${redeemAmount} but only have ${currentDebt} SUSD debt`);
  }

  // Calculate remaining position after redemption
  const collateralAmount = parseFloat(position.collateral_amount || '0');
  const remainingDebt = currentDebt - redeemAmount;
  
  // If not fully redeeming, check if remaining position is still valid
  if (remainingDebt > 0) {
    const collateralValueUSD = collateralAmount * ethPrice;
    const newRatio = collateralValueUSD / remainingDebt;
    const minRatio = 1.5; // 150% minimum
    
    if (newRatio < minRatio) {
      throw new Error(`Redemption would leave position under-collateralized: ${newRatio.toFixed(2)} < ${minRatio}`);
    }
  }

  // Validate minimum redemption amount (prevent dust)
  const minRedemptionAmount = 1; // 1 SUSD minimum
  if (redeemAmount < minRedemptionAmount) {
    throw new Error(`Redemption amount too small: ${redeemAmount} < ${minRedemptionAmount} SUSD`);
  }
}

private async validateLiquidationTransaction(
  request: TransactionRequest,
  userAddress: string,
  ethPrice: number
): Promise<void> {
  // Get user's current position
  const position = await this.dbService.getUserPosition(userAddress);
  
  if (!position) {
    throw new Error('User has no position to liquidate');
  }

  const collateralAmount = parseFloat(position.collateral_amount || '0');
  const stablecoinDebt = parseFloat(position.stablecoin_debt || '0');
  
  // Check if position actually needs liquidation
  const collateralValueUSD = collateralAmount * ethPrice;
  const currentRatio = stablecoinDebt > 0 ? collateralValueUSD / stablecoinDebt : Infinity;
  const liquidationThreshold = 1.2; // 120%
  
  if (currentRatio >= liquidationThreshold) {
    throw new Error(`Position is not eligible for liquidation: ratio ${currentRatio.toFixed(2)} >= ${liquidationThreshold}`);
  }

  // Extract liquidation amount from transaction data
  const liquidationAmount = this.extractLiquidationAmount(request.data);
  
  // Validate liquidation amount doesn't exceed debt
  if (liquidationAmount > stablecoinDebt) {
    throw new Error(`Liquidation amount exceeds debt: ${liquidationAmount} > ${stablecoinDebt}`);
  }

  // Calculate maximum liquidation amount (typically 50% of debt)
  const maxLiquidationAmount = stablecoinDebt * 0.5;
  if (liquidationAmount > maxLiquidationAmount) {
    throw new Error(`Liquidation amount exceeds maximum allowed: ${liquidationAmount} > ${maxLiquidationAmount}`);
  }

  // Validate minimum liquidation amount
  const minLiquidationAmount = 10; // 10 SUSD minimum
  if (liquidationAmount < minLiquidationAmount) {
    throw new Error(`Liquidation amount too small: ${liquidationAmount} < ${minLiquidationAmount} SUSD`);
  }

  // Validate liquidator has enough SUSD to perform liquidation
  // This would require checking liquidator's balance in the stablecoin contract
  // For now, we'll assume this check is done at the smart contract level
}

  // Helper methods
  private extractMintAmount(data: string): number {
    // This would parse the transaction data to extract mint amount
    // Implementation depends on your contract ABI
    return 0; // Simplified for example
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  private extractRedeemAmount(data: string): number {
  try {
    // This would decode the transaction data to extract the redeem amount
    // For now, we'll use a simplified approach
    // In a real implementation, you'd use ethers.utils.defaultAbiCoder.decode
    
    // Assuming the data contains the amount as the first parameter after function selector
    // Function selector is first 4 bytes (8 hex characters)
    const paramData = data.slice(10); // Remove '0x' and function selector
    
    // First 32 bytes (64 hex chars) typically contain the amount
    if (paramData.length >= 64) {
      const amountHex = paramData.slice(0, 64);
      const amountWei = BigInt('0x' + amountHex);
      return Number(amountWei) / 1e18; // Convert from wei to tokens
    }
    
    return 0;
  } catch (error) {
    logger.warn('Failed to extract redeem amount from transaction data:', error);
    return 0;
  }
}

private extractLiquidationAmount(data: string): number {
  try {
    // Similar to extractRedeemAmount but for liquidation transactions
    const paramData = data.slice(10);
    
    if (paramData.length >= 64) {
      const amountHex = paramData.slice(0, 64);
      const amountWei = BigInt('0x' + amountHex);
      return Number(amountWei) / 1e18;
    }
    
    return 0;
  } catch (error) {
    logger.warn('Failed to extract liquidation amount from transaction data:', error);
    return 0;
  }
}
}
