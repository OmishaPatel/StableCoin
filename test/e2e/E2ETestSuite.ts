// test/e2e/E2ETestSuite.ts
import { ethers } from "hardhat";
import { Pool } from "pg";
import axios, { AxiosInstance } from "axios";
import { expect } from "chai";
import { getSmartContractScenarios } from "./scenarios/SmartContractScenarios";
import { getBackendScenarios } from "./scenarios/BackendScenarios";
import { getEventMonitoringScenarios } from "./scenarios/EventMonitoringScenarios";
import { getIntegrationScenarios } from "./scenarios/IntegrationScenarios";
import { getBlockchainServiceScenarios } from "./scenarios/BlockchainServiceScenarios";

export interface TestEnvironment {
  // Blockchain components
  contracts: {
    mockAggregator: any;
    stablecoinToken: any;
    priceOracle: any;
    collateralManager: any;
    liquidationEngine: any;
  };
  
  // Test accounts
  accounts: {
    deployer: any;
    user1: any;
    user2: any;
    liquidator: any;
  };
  
  // Backend components
  database: Pool;
  api: AxiosInstance;
  
  // Event monitoring (when implemented)
  eventMonitor?: any;
}

export interface TestScenario {
  name: string;
  description: string;
  userStory: string;
  steps: TestStep[];
}

export interface TestStep {
  name: string;
  action: (env: TestEnvironment) => Promise<any>;
  validation: (env: TestEnvironment, result: any) => Promise<void>;
  rollback?: (env: TestEnvironment) => Promise<void>;
}

export class E2ETestSuite {
  private env: TestEnvironment;
  private scenarios: TestScenario[] = [];
  
  constructor(env: TestEnvironment) {
    this.env = env;
    this.loadScenarios();
  }
  
  private loadScenarios(): void {
    // Load all test scenarios
    this.scenarios = [
      ...getSmartContractScenarios(),
      ...getBackendScenarios(),
      ...getEventMonitoringScenarios(),
      ...getIntegrationScenarios(),
      ...getBlockchainServiceScenarios()
    ];
  }
  
  async runAllScenarios(): Promise<void> {
    console.log(`🧪 Running ${this.scenarios.length} end-to-end scenarios`);
    
    for (const scenario of this.scenarios) {
      await this.runScenario(scenario);
    }
    
    console.log("🎉 All E2E scenarios completed successfully!");
  }
  
  async runScenario(scenario: TestScenario): Promise<void> {
    console.log(`\n📋 Scenario: ${scenario.name}`);
    console.log(`👤 User Story: ${scenario.userStory}`);
    
    const results: any[] = [];
    
    try {
      for (let i = 0; i < scenario.steps.length; i++) {
        const step = scenario.steps[i];
        console.log(`  ${i + 1}. ${step.name}`);
        
        // Execute step
        const result = await step.action(this.env);
        results.push(result);
        
        // Validate result
        await step.validation(this.env, result);
        console.log(`     ✅ Validated`);
      }
      
      console.log(`✅ Scenario "${scenario.name}" completed successfully`);
      
    } catch (error) {
      console.log(`❌ Scenario "${scenario.name}" failed:`, error);
      
      // Rollback steps in reverse order
      for (let i = results.length - 1; i >= 0; i--) {
        const step = scenario.steps[i];
        if (step.rollback) {
          try {
            await step.rollback(this.env);
          } catch (rollbackError) {
            console.log(`⚠️ Rollback failed for step ${i + 1}:`, rollbackError);
          }
        }
      }
      
      throw error;
    }
  }
  
  // Scenario definitions will be added below...
}
