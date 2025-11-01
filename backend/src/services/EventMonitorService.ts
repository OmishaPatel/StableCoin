import { ethers } from 'ethers';
import { EventEmitter } from 'events';
import { DatabaseService } from './DatabaseService';
import { PoolClient } from 'pg';
import { OracleService } from './OracleService';

interface ContractEvent {
  contractAddress: string;
  eventName: string;
  blockNumber: number;
  transactionHash: string;
  logIndex: number;
  args: any[];
  timestamp: number;
}

interface MonitorConfig {
  rpcUrl: string;
  contracts: {
    address: string;
    abi: any[];
    startBlock?: number;
  }[];
  batchSize: number;
  confirmationBlocks: number;
  maxRetries: number;
}

export class EventMonitorService extends EventEmitter {
  private provider: ethers.Provider;
  private contracts: Map<string, ethers.Contract> = new Map();
  private lastProcessedBlock: number = 0;
  private isRunning: boolean = false;
  private processingQueue: ContractEvent[] = [];
  private isProcessing: boolean = false;
  private blockQueue: number[] = [];
  
  constructor(
    private config: MonitorConfig,
    private db: DatabaseService,
    private logger: any,
    private oracleService?: OracleService
  ) {
    super();
    this.provider = new ethers.JsonRpcProvider(config.rpcUrl);
    this.initializeContracts();
  }

  private initializeContracts(): void {
    for (const contractConfig of this.config.contracts) {
      const contract = new ethers.Contract(
        contractConfig.address,
        contractConfig.abi,
        this.provider
      );
      this.contracts.set(contractConfig.address, contract);
    }
  }

  async start(): Promise<void> {
    if (this.isRunning) return;
    
    this.isRunning = true;
    this.logger.info('Starting event monitor service');
    
    // Get last processed block from database
    this.lastProcessedBlock = await this.db.getLastProcessedBlock();
    this.logger.info(`Starting from block ${this.lastProcessedBlock}`);
    
    // Start listening for new blocks
    this.provider.on('block', this.handleNewBlock.bind(this));
    this.logger.info('Block listener attached');
    
    // Process any missed events in the background (non-blocking)
    this.processMissedEvents().catch(error => {
      this.logger.error('Error processing missed events:', error);
    });
    
    this.emit('started');
  }

  async stop(): Promise<void> {
    if (!this.isRunning) return;
    
    this.isRunning = false;
    this.provider.removeAllListeners('block');
    
    // Process remaining events in queue
    await this.processEventBatch();
    
    this.logger.info('Event monitor service stopped');
    this.emit('stopped');
  }

  private async handleNewBlock(blockNumber: number): Promise<void> {
    try {
      // Wait for confirmation blocks before processing
      const confirmedBlock = blockNumber - this.config.confirmationBlocks;
      
      this.logger.info(`New block ${blockNumber}, confirmed block ${confirmedBlock}, last processed ${this.lastProcessedBlock}`);
      
      if (confirmedBlock <= this.lastProcessedBlock) return;
      
      // Add blocks to queue for sequential processing
      for (let block = this.lastProcessedBlock + 1; block <= confirmedBlock; block++) {
        // Only add if not already in queue
        if (!this.blockQueue.includes(block)) {
          this.blockQueue.push(block);
        }
      }
      
      // Process blocks sequentially (non-concurrent)
      await this.processBlockQueue();
      
    } catch (error) {
      this.logger.error('Error handling new block:', error);
      this.emit('error', error);
    }
  }

  private async processBlockQueue(): Promise<void> {
    // Prevent concurrent processing
    if (this.isProcessing) {
      this.logger.debug('Block processing already in progress, skipping');
      return;
    }

    this.isProcessing = true;
    
    try {
      // Process blocks in order
      while (this.blockQueue.length > 0) {
        const block = this.blockQueue.shift()!;
        
        // Skip if already processed
        if (block <= this.lastProcessedBlock) continue;
        
        this.logger.info(`Processing block ${block} sequentially`);
        await this.processBlock(block);
        
        // Update last processed block after each successful block
        this.lastProcessedBlock = block;
        await this.db.updateLastProcessedBlock(block);
        
        this.logger.info(`Successfully processed block ${block}`);
      }
    } catch (error) {
      this.logger.error('Error in block queue processing:', error);
      throw error;
    } finally {
      this.isProcessing = false;
    }
  }

  private async processBlock(blockNumber: number): Promise<void> {
    const events: ContractEvent[] = [];
    
    // Get events from all monitored contracts
    for (const [address, contract] of this.contracts) {
      try {
        const contractEvents = await this.getContractEvents(
          contract, 
          address, 
          blockNumber
        );
        this.logger.info(`Found ${contractEvents.length} events in block ${blockNumber} for contract ${address}`);
        events.push(...contractEvents);
      } catch (error) {
        this.logger.error(`Error getting events for contract ${address}:`, error);
        throw error;
      }
    }
    
    if (events.length > 0) {
      this.logger.info(`Processing ${events.length} events from block ${blockNumber}`);
      
      // Sort events by log index to ensure correct order within the block
      events.sort((a, b) => a.logIndex - b.logIndex);
      
      // Process events immediately in the correct order
      for (const event of events) {
        await this.processSingleEvent(event);
      }
    }
  }

  private async processSingleEvent(event: ContractEvent): Promise<void> {
    try {
      await this.db.transaction(async (trx) => {
        await this.processEvent(event, trx);
      });
      
      this.logger.debug(`Successfully processed event ${event.eventName} from block ${event.blockNumber}`);
      this.emit('eventProcessed', event);
      
    } catch (error) {
      this.logger.error(`Error processing single event ${event.eventName}:`, error);
      throw error;
    }
  }

  private async getContractEvents(
    contract: ethers.Contract, 
    address: string, 
    blockNumber: number
  ): Promise<ContractEvent[]> {
    const events: ContractEvent[] = [];
    
    try {
      // Get block to extract timestamp
      const block = await this.provider.getBlock(blockNumber);
      if (!block) {
        this.logger.warn(`Block ${blockNumber} not found`);
        return events;
      }
      
      // Query events for this specific block
      const filter = {
        address: address,
        fromBlock: blockNumber,
        toBlock: blockNumber
      };
      
      this.logger.debug(`Querying events for contract ${address} in block ${blockNumber}`);
      const logs = await this.provider.getLogs(filter);
      this.logger.debug(`Found ${logs.length} raw logs in block ${blockNumber} for contract ${address}`);
      
      for (const log of logs) {
        try {
          const parsedLog = contract.interface.parseLog({
            topics: log.topics,
            data: log.data
          });
          
          if (parsedLog) {
            this.logger.info(`Parsed event: ${parsedLog.name} from ${address} in block ${blockNumber}`);
            events.push({
              contractAddress: address,
              eventName: parsedLog.name,
              blockNumber: log.blockNumber,
              transactionHash: log.transactionHash,
              logIndex: log.index,
              args: parsedLog.args,
              timestamp: block.timestamp
            });
          }
        } catch (parseError) {
          // Skip unparseable logs (might be from other contracts)
          this.logger.debug(`Could not parse log in block ${blockNumber}:`, parseError);
          continue;
        }
      }
    } catch (error) {
      this.logger.error(`Error getting events for contract ${address} in block ${blockNumber}:`, error);
      throw error;
    }
    
    return events;
  }

  private async processEventBatch(): Promise<void> {
    if (this.processingQueue.length === 0) return;
    
    const batch = this.processingQueue.splice(0, this.config.batchSize);
    
    try {
      await this.db.transaction(async (trx: PoolClient) => {
        for (const event of batch) {
          await this.processEvent(event, trx);
        }
      });
      
      this.logger.info(`Processed batch of ${batch.length} events`);
      this.emit('batchProcessed', batch.length);
      
    } catch (error) {
      this.logger.error('Error processing event batch:', error);
      // Re-add events to queue for retry
      this.processingQueue.unshift(...batch);
      throw error;
    }
  }

  private async processEvent(event: ContractEvent, trx?: PoolClient): Promise<void> {
    // Store raw event data with BigInt serialization
    const serializedArgs = JSON.stringify(event.args, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value
    );
    
    await this.db.insertEvent({
      contract_address: event.contractAddress,
      event_name: event.eventName,
      block_number: event.blockNumber,
      transaction_hash: event.transactionHash,
      log_index: event.logIndex,
      event_data: serializedArgs,
      timestamp: new Date(event.timestamp * 1000),
      processed: false
    }, trx);
    
    // Process specific event types
    await this.processSpecificEvent(event, trx);
    
    this.emit('eventProcessed', event);
  }

  private async processSpecificEvent(event: ContractEvent, trx?: PoolClient): Promise<void> {
    this.logger.info(`Processing event: ${event.eventName} from ${event.contractAddress}`);
    
    switch (event.eventName) {
      case 'CollateralDeposited':
        await this.handleCollateralDeposited(event, trx);
        break;
      case 'StablecoinMinted':
        await this.handleStablecoinMinted(event, trx);
        break;
      case 'StablecoinRedeemed':
        await this.handleStablecoinRedeemed(event, trx);
        break;
      case 'PositionLiquidated':
        await this.handlePositionLiquidated(event, trx);
        break;
      default:
        this.logger.debug(`Unhandled event type: ${event.eventName}`);
    }
  }

  private async handleCollateralDeposited(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, amount] = event.args;
    
    this.logger.info(`Processing CollateralDeposited: user=${user}, amount=${amount.toString()}`);
    
    // Get current ETH price from oracle
    let ethPrice = 2000; // Fallback price
    if (this.oracleService) {
      try {
        const priceData = await this.oracleService.getCurrentPrice();
        ethPrice = parseFloat(priceData.price);
      } catch (error) {
        this.logger.warn('Failed to fetch ETH price, using fallback', error);
      }
    }
    
    // Convert BigInt to string for database storage
    const amountStr = amount.toString();
    
    // IMPORTANT: Update user collateral FIRST to ensure user exists in database
    await this.db.updateUserCollateral(user, amountStr, 'deposit', ethPrice, trx);
    
    // Convert wei to token units for database storage
    const amountTokens = (Number(amount) / 1e18).toString();
    
    // THEN insert transaction record
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user.toLowerCase(),
      transaction_type: 'deposit',
      amount: amountTokens,
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
    
    this.logger.info(`Successfully processed CollateralDeposited for user ${user}`);
  }

  private async handleStablecoinMinted(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, amount] = event.args;
    
    this.logger.info(`Processing StablecoinMinted: user=${user}, amount=${amount.toString()}`);
    
    // Get current ETH price from oracle
    let ethPrice = 2000; // Fallback price
    if (this.oracleService) {
      try {
        const priceData = await this.oracleService.getCurrentPrice();
        ethPrice = parseFloat(priceData.price);
      } catch (error) {
        this.logger.warn('Failed to fetch ETH price, using fallback', error);
      }
    }
    
    // Convert BigInt to string for database storage
    const amountStr = amount.toString();
    
    await this.db.updateUserDebt(user, amountStr, 'increase', ethPrice, trx);
    // Convert wei to token units for database storage
    const amountTokens = (Number(amount) / 1e18).toString();
    
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user.toLowerCase(),
      transaction_type: 'mint',
      amount: amountTokens,
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
    
    this.logger.info(`Successfully processed StablecoinMinted for user ${user}`);
  }

  private async handleStablecoinRedeemed(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, amount] = event.args;
    
    this.logger.info(`Processing StablecoinRedeemed: user=${user}, amount=${amount.toString()}`);
    
    // Get current ETH price from oracle
    let ethPrice = 2000;
    if (this.oracleService) {
      try {
        const priceData = await this.oracleService.getCurrentPrice();
        ethPrice = parseFloat(priceData.price);
      } catch (error) {
        this.logger.warn('Failed to fetch ETH price, using fallback', error);
      }
    }
    
    // Convert BigInt to string for database storage
    const amountStr = amount.toString();
    
    await this.db.updateUserDebt(user, amountStr, 'decrease', ethPrice, trx);
    
    // Convert wei to token units for database storage
    const amountTokens = (Number(amount) / 1e18).toString();
    
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user.toLowerCase(), // Ensure consistent case
      transaction_type: 'redeem',
      amount: amountTokens,
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
    
    this.logger.info(`Successfully processed StablecoinRedeemed for user ${user}`);
  }

  private async handlePositionLiquidated(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, liquidator, collateralAmount, debtAmount, penalty] = event.args;
    
    // Get current ETH price from oracle
    let ethPrice = 2000;
    if (this.oracleService) {
      try {
        const priceData = await this.oracleService.getCurrentPrice();
        ethPrice = parseFloat(priceData.price);
      } catch (error) {
        this.logger.warn('Failed to fetch ETH price, using fallback', error);
      }
    }
    
    // Update user's collateral and debt
    await this.db.updateUserCollateral(user, collateralAmount, 'withdraw', ethPrice, trx);
    await this.db.updateUserDebt(user, debtAmount, 'decrease', ethPrice, trx);
    
    // Record liquidation transaction
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user,
      transaction_type: 'liquidation',
      amount: collateralAmount.toString(),
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed',
      metadata: JSON.stringify({
        liquidator: liquidator,
        debtAmount: debtAmount.toString(),
        penalty: penalty.toString()
      })
    }, trx);
  }

  // Handle blockchain reorganizations
  async handleReorganization(newBlock: number, oldBlock: number): Promise<void> {
    this.logger.warn(`Blockchain reorganization detected: ${oldBlock} -> ${newBlock}`);
    
    try {
      // Remove events from replaced blocks
      await this.db.removeEventsAfterBlock(oldBlock);
      
      // Reset last processed block
      this.lastProcessedBlock = oldBlock - 1;
      await this.db.updateLastProcessedBlock(this.lastProcessedBlock);
      
      // Reprocess from the reorganization point
      await this.processMissedEvents();
      
      this.emit('reorganizationHandled', { oldBlock, newBlock });
      
    } catch (error) {
      this.logger.error('Error handling reorganization:', error);
      throw error;
    }
  }

  async processMissedEvents(): Promise<void> {
    try {
      const currentBlock = await this.provider.getBlockNumber();
      const confirmedBlock = currentBlock - this.config.confirmationBlocks;
      
      this.logger.info(`Current block: ${currentBlock}, Confirmed block: ${confirmedBlock}, Last processed: ${this.lastProcessedBlock}`);
      
      // Check if we should skip historical events (useful for demos/fresh starts)
      const skipHistorical = process.env.SKIP_HISTORICAL_EVENTS === 'true';
      
      // If starting from block 0 (fresh database), sync existing blockchain state first
      if (this.lastProcessedBlock === 0) {
        if (skipHistorical) {
          this.logger.info('Skipping historical events - starting from current block');
          this.lastProcessedBlock = confirmedBlock;
          await this.db.updateLastProcessedBlock(confirmedBlock);
          return;
        }
        await this.syncExistingPositions();
      }
      
      if (confirmedBlock <= this.lastProcessedBlock) {
        this.logger.info('No missed events to process');
        return;
      }
      
      const blocksToProcess = confirmedBlock - this.lastProcessedBlock;
      
      // If too many blocks behind, warn and optionally skip
      if (blocksToProcess > 1000 && skipHistorical) {
        this.logger.warn(`${blocksToProcess} blocks behind - skipping to current block due to SKIP_HISTORICAL_EVENTS=true`);
        this.lastProcessedBlock = confirmedBlock;
        await this.db.updateLastProcessedBlock(confirmedBlock);
        return;
      }
      
      this.logger.info(`Processing missed events from block ${this.lastProcessedBlock + 1} to ${confirmedBlock}`);
      
      // Add missed blocks to queue for sequential processing
      const blocksToAdd = confirmedBlock - this.lastProcessedBlock;
      this.logger.info(`Adding ${blocksToAdd} blocks to processing queue`);
      this.logger.info(`Range: ${this.lastProcessedBlock + 1} to ${confirmedBlock}`);
      
      // Clear queue first to avoid duplicates
      this.blockQueue = [];
      
      let addedCount = 0;
      for (let block = this.lastProcessedBlock + 1; block <= confirmedBlock; block++) {
        this.blockQueue.push(block);
        addedCount++;
        if (addedCount <= 3) {
          this.logger.info(`Added block ${block} to queue`);
        }
      }
      
      this.logger.info(`Queue size after loop: ${this.blockQueue.length} blocks (added ${addedCount})`);
      
      // Process all queued blocks sequentially
      await this.processBlockQueue();
      
      this.logger.info(`Completed processing missed events up to block ${this.lastProcessedBlock}`);
    } catch (error) {
      this.logger.error('Error in processMissedEvents:', error);
      throw error;
    }
  }

  /**
   * Sync existing blockchain positions to database when starting fresh
   * This handles cases where the database was reset but blockchain state persists
   */
  private async syncExistingPositions(): Promise<void> {
    this.logger.info('Syncing existing blockchain positions to database...');
    
    try {
      // Get all CollateralManager contracts
      for (const [address, contract] of this.contracts) {
        // Check if this is a CollateralManager contract by looking for userPositions method
        try {
          // Get all historical CollateralDeposited events to find users with positions
          const filter = contract.filters.CollateralDeposited();
          const events = await contract.queryFilter(filter, 0, 'latest');
          
          const uniqueUsers = new Set<string>();
          for (const event of events) {
            try {
              // Check if event is already parsed (EventLog) or needs parsing (Log)
              if ('args' in event && event.args && event.args[0]) {
                // EventLog - already parsed
                uniqueUsers.add(event.args[0].toLowerCase());
              } else {
                // Log - needs manual parsing
                const parsedLog = contract.interface.parseLog({
                  topics: event.topics,
                  data: event.data
                });
                if (parsedLog && parsedLog.args && parsedLog.args[0]) {
                  uniqueUsers.add(parsedLog.args[0].toLowerCase());
                }
              }
            } catch (parseError) {
              this.logger.debug(`Could not parse historical event:`, parseError);
              continue;
            }
          }
          
          this.logger.info(`Found ${uniqueUsers.size} unique users with collateral deposits`);
          
          // Sync each user's current position
          for (const userAddress of uniqueUsers) {
            try {
              // Get current position from blockchain
              const position = await contract.userPositions(userAddress);
              const [collateralAmount, stablecoinDebt] = position;
              
              if (collateralAmount > 0n || stablecoinDebt > 0n) {
                // Convert to token units for database
                const collateralTokens = (Number(collateralAmount) / 1e18).toString();
                const debtTokens = (Number(stablecoinDebt) / 1e18).toString();
                
                // Update database with current blockchain state
                await this.db.updateUserCollateral(userAddress, collateralAmount.toString(), 'sync');
                if (stablecoinDebt > 0n) {
                  await this.db.updateUserDebt(userAddress, stablecoinDebt.toString(), 'increase');
                }
                
                this.logger.info(`Synced user ${userAddress}: ${collateralTokens} ETH collateral, ${debtTokens} SUSD debt`);
              }
            } catch (error) {
              this.logger.warn(`Failed to sync position for user ${userAddress}:`, error);
            }
          }
        } catch (error) {
          this.logger.debug(`Contract ${address} does not appear to be CollateralManager:`, error);
        }
      }
      
      this.logger.info('Completed syncing existing positions');
    } catch (error) {
      this.logger.error('Error syncing existing positions:', error);
      throw error;
    }
  }
  public getHealthStatus(): {
  isRunning: boolean;
} {
  return {
    isRunning: this.isRunning,
  };
}


}
