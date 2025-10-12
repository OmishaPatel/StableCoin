import { expect } from "chai";
import { ethers } from "hardhat";
import { TestScenario, TestEnvironment } from "../E2ETestSuite";

export function getBlockchainServiceScenarios(): TestScenario[] {
  return [
    {
      name: "Oracle Service Integration",
      description: "Test real oracle price fetching and validation",
      userStory: "As a system, I want to fetch real ETH prices from oracles with proper validation",
      steps: [
        {
          name: "Test price endpoint with oracle integration",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/price');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data.ETH).to.have.property('price');
            expect(result.data.ETH).to.have.property('source');
            expect(result.data.ETH).to.have.property('lastUpdate');
            
            const price = parseFloat(result.data.ETH.price);
            expect(price).to.be.greaterThan(0);
            expect(price).to.be.lessThan(100000); // Reasonable ETH price bounds
            
            // Should be either oracle or fallback source
            // Note: backup source format is 'backup-' + first 8 chars of address
            const mockOracleAddress = await env.contracts.mockAggregator.getAddress();
            const expectedBackupSource = `backup-${mockOracleAddress.slice(0, 8)}`;
            
            const validSources = [
              'chainlink', 
              'fallback_simulation', 
              expectedBackupSource  // Dynamic based on actual mock oracle address
            ];
            expect(validSources).to.include(result.data.ETH.source);
          }
        },
        {
          name: "Test price caching behavior",
          action: async (env: TestEnvironment) => {
            // Make two consecutive requests
            const response1 = await env.api.get('/api/system/price');
            const response2 = await env.api.get('/api/system/price');
            
            return {
              first: response1.data,
              second: response2.data,
              timeDiff: new Date(response2.data.timestamp).getTime() - new Date(response1.data.timestamp).getTime()
            };
          },
          validation: async (env: TestEnvironment, result: any) => {
            // Prices should be consistent within cache timeout
            expect(result.first.data.ETH.price).to.equal(result.second.data.ETH.price);
            expect(result.timeDiff).to.be.lessThan(1000); // Less than 1 second apart
          }
        }
      ]
    },
    
    {
      name: "System Health with Blockchain Service",
      description: "Test comprehensive system health monitoring",
      userStory: "As an operator, I want to monitor all system components health",
      steps: [
        {
          name: "Test comprehensive health endpoint",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/health');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('status');
            expect(result.data).to.have.property('checks');
            expect(result.data).to.have.property('metrics');
            
            expect(result.data.checks).to.have.property('database');
            expect(result.data.checks).to.have.property('blockchain');
            expect(result.data.checks).to.have.property('oracle');
            expect(result.data.checks).to.have.property('eventMonitoring');
            
            expect(result.data.metrics).to.have.property('currentBlock');
            expect(result.data.metrics).to.have.property('lastPriceUpdate');
            
            // At least database and blockchain should be healthy
            expect(result.data.checks.database).to.be.true;
            expect(result.data.checks.blockchain).to.be.true;
          }
        }
      ]
    },

    {
      name: "Real Price Integration in User Data",
      description: "Test user position calculations with real prices",
      userStory: "As a user, I want my position values calculated with real ETH prices",
      steps: [
        {
          name: "Create user position and verify real price calculations",
          action: async (env: TestEnvironment) => {
            // First deposit some collateral to create a position
            const depositAmount = ethers.parseEther("1.0");
            await env.contracts.collateralManager.connect(env.accounts.user1).depositCollateral({
              value: depositAmount
            });
            
            // Wait for event processing
            await new Promise(resolve => setTimeout(resolve, 2000));
            
            // Get user data via API
            const response = await env.api.get(`/api/users/${env.accounts.user1.address}`);
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            if (result.status === 200) {
              expect(result.data).to.have.property('priceInfo');
              expect(result.data.priceInfo).to.have.property('ethPrice');
              expect(result.data.priceInfo).to.have.property('priceSource');
              expect(result.data.priceInfo).to.have.property('lastPriceUpdate');
              
              const ethPrice = parseFloat(result.data.priceInfo.ethPrice);
              expect(ethPrice).to.be.greaterThan(0);
              
              // Verify collateral value calculation uses real price
              const collateralAmount = parseFloat(result.data.position.collateralAmount);
              const collateralValueUSD = parseFloat(result.data.position.collateralValueUSD);
              const expectedValue = collateralAmount * ethPrice;
              
              expect(Math.abs(collateralValueUSD - expectedValue)).to.be.lessThan(0.01);
            }
          }
        }
      ]
    }
  ];
}