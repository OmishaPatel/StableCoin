// test/e2e/scenarios/BackendScenarios.ts
import { expect } from "chai";
import { TestScenario, TestEnvironment } from "../E2ETestSuite";

export function getBackendScenarios(): TestScenario[] {
  return [
    {
      name: "Backend Health and Connectivity",
      description: "Verify backend services are running and connected",
      userStory: "As a developer, I want to ensure all backend services are healthy",
      steps: [
        {
          name: "Check basic health endpoint",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/health');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal('healthy');
            expect(result.uptime).to.be.greaterThan(0);
          }
        },
        {
          name: "Check detailed health with database and blockchain",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/health/detailed');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal('healthy');
            expect(result.checks.database).to.be.true;
            expect(result.checks.blockchain).to.be.true;
          }
        }
      ]
    }
    
,
    {
      name: "User Data API Endpoints",
      description: "Test comprehensive user data API endpoints",
      userStory: "As a frontend developer, I want to fetch user position data via API",
      steps: [
        {
          name: "Test user listing endpoint",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/users');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('users');
            expect(result.data.users).to.be.an('array');
            expect(result.data).to.have.property('pagination');
            expect(result.data.pagination).to.have.property('limit');
            expect(result.data.pagination).to.have.property('offset');
          }
        },
        {
          name: "Test user lookup with valid address format",
          action: async (env: TestEnvironment) => {
            console.log(`     🔍 Testing user lookup for: ${env.accounts.user1.address}`);
            try {
              const response = await env.api.get(`/api/users/${env.accounts.user1.address}`);
              console.log(`     📊 API Response Status: ${response.status}`);
              if (response.status === 200) {
                console.log(`     📊 User Data:`, JSON.stringify(response.data.data, null, 2));
              }
              return { status: response.status, data: response.data };
            } catch (error: any) {
              console.log(`     ❌ API Error: ${error.response?.status}`);
              return { status: error.response?.status, data: error.response?.data };
            }
          },
          validation: async (env: TestEnvironment, result: any) => {
            // Should either return user data (200) or not found (404)
            expect([200, 404]).to.include(result.status);
            if (result.status === 200) {
              expect(result.data.data).to.have.property('address');
              expect(result.data.data).to.have.property('position');
              expect(result.data.data.position).to.have.property('collateralAmount');
              expect(result.data.data.position).to.have.property('stablecoinDebt');
            }
          }
        },
        {
          name: "Test user lookup with invalid address format",
          action: async (env: TestEnvironment) => {
            try {
              const response = await env.api.get('/api/users/invalid-address');
              return { status: response.status, data: response.data };
            } catch (error: any) {
              return { status: error.response?.status, data: error.response?.data };
            }
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal(400);
            expect(result.data.error.code).to.equal('VALIDATION_ERROR');
          }
        },
        {
          name: "Test pagination parameters validation",
          action: async (env: TestEnvironment) => {
            try {
              const response = await env.api.get('/api/users?limit=invalid');
              return { status: response.status, data: response.data };
            } catch (error: any) {
              return { status: error.response?.status, data: error.response?.data };
            }
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal(400);
            expect(result.data.error.code).to.equal('VALIDATION_ERROR');
          }
        }
      ]
    },
    {
      name: "System Data API Endpoints",
      description: "Test comprehensive system data API endpoints",
      userStory: "As a frontend developer, I want to fetch system statistics and parameters",
      steps: [
        {
          name: "Fetch system statistics",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/stats');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('system');
            expect(result.data).to.have.property('users');
            expect(result.data).to.have.property('transactions');
            expect(result.data).to.have.property('blockchain');
            
            expect(result.data.system).to.have.property('totalValueLocked');
            expect(result.data.system).to.have.property('totalDebt');
            expect(result.data.system).to.have.property('systemCollateralizationRatio');
            
            expect(result.data.users).to.have.property('totalUsers');
            expect(result.data.users).to.have.property('activeUsers');
            expect(result.data.users).to.have.property('usersAtRisk');
          }
        },
        {
          name: "Fetch system parameters",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/parameters');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('collateral');
            expect(result.data).to.have.property('fees');
            expect(result.data).to.have.property('limits');
            expect(result.data).to.have.property('oracle');
            
            expect(result.data.collateral).to.have.property('minimumCollateralizationRatio');
            expect(result.data.collateral).to.have.property('liquidationThreshold');
            expect(result.data.fees).to.have.property('mintingFee');
            expect(result.data.fees).to.have.property('redemptionFee');
          }
        },
        {
          name: "Fetch price information",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/price');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('ETH');
            expect(result.data).to.have.property('SUSD');
            expect(result.data).to.have.property('ratios');
            
            expect(result.data.ETH).to.have.property('price');
            expect(result.data.ETH).to.have.property('currency');
            expect(result.data.ETH).to.have.property('lastUpdate');
            
            expect(result.data.SUSD).to.have.property('price');
            expect(result.data.SUSD).to.have.property('currency');
          }
        },
        {
          name: "Fetch system health information",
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
            expect(result.data.checks).to.have.property('eventMonitoring');
            
            expect(['healthy', 'degraded']).to.include(result.data.status);
          }
        },
        {
          name: "Fetch recent system activity",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/recent-activity');
            return response.data;
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.data).to.have.property('recentTransactions');
            expect(result.data).to.have.property('recentUserActivity');
            expect(result.data.recentTransactions).to.be.an('array');
            expect(result.data.recentUserActivity).to.be.an('array');
          }
        }
      ]
    },
    {
      name: "API Security and Rate Limiting",
      description: "Test API authentication and rate limiting mechanisms",
      userStory: "As a system administrator, I want to ensure API security measures are working",
      steps: [
        {
          name: "Test API without authentication (public endpoints)",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/stats');
            return { status: response.status, data: response.data };
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal(200);
            expect(result.data).to.have.property('data');
          }
        },
        {
          name: "Test API with valid authentication header",
          action: async (env: TestEnvironment) => {
            const response = await env.api.get('/api/system/stats', {
              headers: { 'X-API-Key': 'demo-api-key-123' }
            });
            return { status: response.status, data: response.data };
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal(200);
            expect(result.data).to.have.property('data');
          }
        },
        {
          name: "Test 404 handling for non-existent endpoints",
          action: async (env: TestEnvironment) => {
            try {
              const response = await env.api.get('/api/nonexistent-endpoint');
              return { status: response.status, data: response.data };
            } catch (error: any) {
              return { status: error.response?.status, data: error.response?.data };
            }
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.status).to.equal(404);
            expect(result.data.error.code).to.equal('NOT_FOUND');
          }
        }
      ]
    }
  ];
}