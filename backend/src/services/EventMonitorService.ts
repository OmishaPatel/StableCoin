import { ethers } from 'ethers';
import { EventEmitter } from 'events';
import { DatabaseService } from '@/services/DatabaseService';
import Logger from '@/middleware/logger';
import { PoolClient } from 'pg';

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
  
  constructor(
    private config: MonitorConfig,
    private db: DatabaseService,
    private logger: Logger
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
    
    // Start listening for new blocks
    this.provider.on('block', this.handleNewBlock.bind(this));
    
    // Process any missed events
    await this.processMissedEvents();
    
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
      
      if (confirmedBlock <= this.lastProcessedBlock) return;
      
      // Process blocks sequentially to maintain order
      for (let block = this.lastProcessedBlock + 1; block <= confirmedBlock; block++) {
        await this.processBlock(block);
      }
      
      this.lastProcessedBlock = confirmedBlock;
      await this.db.updateLastProcessedBlock(confirmedBlock);
      
    } catch (error) {
      this.logger.error('Error handling new block:', error);
      this.emit('error', error);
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
        events.push(...contractEvents);
      } catch (error) {
        this.logger.error(`Error getting events for contract ${address}:`, error);
        throw error;
      }
    }
    
    // Add events to processing queue
    this.processingQueue.push(...events);
    
    // Process batch if queue is full
    if (this.processingQueue.length >= this.config.batchSize) {
      await this.processEventBatch();
    }
  }

  private async getContractEvents(
    contract: ethers.Contract, 
    address: string, 
    blockNumber: number
  ): Promise<ContractEvent[]> {
    const events: ContractEvent[] = [];
    
    // Get block to extract timestamp
    const block = await this.provider.getBlock(blockNumber);
    if (!block) return events;
    
    // Query events for this specific block
    const filter = {
      address: address,
      fromBlock: blockNumber,
      toBlock: blockNumber
    };
    
    const logs = await this.provider.getLogs(filter);
    
    for (const log of logs) {
      try {
        const parsedLog = contract.interface.parseLog({
          topics: log.topics,
          data: log.data
        });
        
        if (parsedLog) {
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
      } catch (error) {
        // Skip unparseable logs (might be from other contracts)
        continue;
      }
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
    // Store raw event data
    await this.db.insertEvent({
      contract_address: event.contractAddress,
      event_name: event.eventName,
      block_number: event.blockNumber,
      transaction_hash: event.transactionHash,
      log_index: event.logIndex,
      event_data: JSON.stringify(event.args),
      timestamp: new Date(event.timestamp * 1000),
      processed: false
    }, trx);
    
    // Process specific event types
    await this.processSpecificEvent(event, trx);
    
    this.emit('eventProcessed', event);
  }

  private async processSpecificEvent(event: ContractEvent, trx?: PoolClient): Promise<void> {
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
    
    await this.db.updateUserCollateral(user, amount, 'deposit', trx);
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user,
      transaction_type: 'deposit',
      amount: amount.toString(),
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
  }

  private async handleStablecoinMinted(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, amount] = event.args;
    
    await this.db.updateUserDebt(user, amount, 'increase', trx);
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user,
      transaction_type: 'mint',
      amount: amount.toString(),
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
  }

  private async handleStablecoinRedeemed(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, amount] = event.args;
    
    await this.db.updateUserDebt(user, amount, 'decrease', trx);
    await this.db.insertTransaction({
      tx_hash: event.transactionHash,
      user_address: user,
      transaction_type: 'redeem',
      amount: amount.toString(),
      block_number: event.blockNumber,
      timestamp: new Date(event.timestamp * 1000),
      status: 'confirmed'
    }, trx);
  }

  private async handlePositionLiquidated(event: ContractEvent, trx?: PoolClient): Promise<void> {
    const [user, liquidator, collateralAmount, debtAmount, penalty] = event.args;
    
    // Update user's collateral and debt
    await this.db.updateUserCollateral(user, collateralAmount, 'withdraw', trx);
    await this.db.updateUserDebt(user, debtAmount, 'decrease', trx);
    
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

  private async processMissedEvents(): Promise<void> {
    const currentBlock = await this.provider.getBlockNumber();
    const confirmedBlock = currentBlock - this.config.confirmationBlocks;
    
    if (confirmedBlock <= this.lastProcessedBlock) return;
    
    this.logger.info(`Processing missed events from block ${this.lastProcessedBlock + 1} to ${confirmedBlock}`);
    
    // Process in chunks to avoid overwhelming the system
    const chunkSize = 1000;
    for (let start = this.lastProcessedBlock + 1; start <= confirmedBlock; start += chunkSize) {
      const end = Math.min(start + chunkSize - 1, confirmedBlock);
      await this.processBlockRange(start, end);
    }
  }

  private async processBlockRange(startBlock: number, endBlock: number): Promise<void> {
    for (let block = startBlock; block <= endBlock; block++) {
      await this.processBlock(block);
      
      // Process any queued events
      if (this.processingQueue.length >= this.config.batchSize) {
        await this.processEventBatch();
      }
    }
    
    // Process remaining events
    await this.processEventBatch();
  }
}
