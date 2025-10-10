// test/e2e/scenarios/SmartContractScenarios.ts
import { ethers } from "hardhat";
import { expect } from "chai";
import { TestScenario, TestEnvironment } from "../E2ETestSuite";

export function getSmartContractScenarios(): TestScenario[] {
  return [
    {
      name: "Complete User Journey - Deposit to Withdrawal",
      description: "User deposits ETH, mints stablecoins, redeems some, and withdraws collateral",
      userStory: "As a user, I want to use my ETH as collateral to mint stablecoins and manage my position",
      steps: [
        {
          name: "Check initial user state",
          action: async (env: TestEnvironment) => {
            // userPositions mapping returns individual fields, not a struct
            const [collateralAmount, stablecoinDebt, lastUpdateBlock] = await env.contracts.collateralManager.userPositions(env.accounts.user1.address);
            const tokenBalance = await env.contracts.stablecoinToken.balanceOf(env.accounts.user1.address);
            return { 
              position: { collateralAmount, stablecoinDebt, lastUpdateBlock }, 
              tokenBalance 
            };
          },
          validation: async (env: TestEnvironment, result: any) => {
            expect(result.position.collateralAmount).to.equal(0);
            expect(result.position.stablecoinDebt).to.equal(0);
            expect(result.tokenBalance).to.equal(0);
          }
        },
        {
          name: "Deposit 2 ETH as collateral",
          action: async (env: TestEnvironment) => {
            const depositAmount = ethers.parseEther("2.0");
            const tx = await env.contracts.collateralManager
              .connect(env.accounts.user1)
              .depositCollateral({ value: depositAmount });
            const receipt = await tx.wait();
            return { depositAmount, receipt };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const [collateralAmount] = await env.contracts.collateralManager.userPositions(env.accounts.user1.address);
            expect(collateralAmount).to.equal(result.depositAmount);
            
            // Check event emission
            const events = result.receipt.logs.filter((log: any) => 
              log.topics[0] === env.contracts.collateralManager.interface.getEvent("CollateralDeposited").topicHash
            );
            expect(events.length).to.equal(1);
          }
        },
        {
          name: "Mint 1000 stablecoins",
          action: async (env: TestEnvironment) => {
            const mintAmount = ethers.parseEther("1000");
            const tx = await env.contracts.collateralManager
              .connect(env.accounts.user1)
              .mintStablecoin(mintAmount);
            const receipt = await tx.wait();
            return { mintAmount, receipt };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const tokenBalance = await env.contracts.stablecoinToken.balanceOf(env.accounts.user1.address);
            expect(tokenBalance).to.equal(result.mintAmount);
            
            const [, stablecoinDebt] = await env.contracts.collateralManager.userPositions(env.accounts.user1.address);
            expect(stablecoinDebt).to.equal(result.mintAmount);
          }
        },
        {
          name: "Redeem 250 stablecoins",
          action: async (env: TestEnvironment) => {
            const redeemAmount = ethers.parseEther("250");
            const tx = await env.contracts.collateralManager
              .connect(env.accounts.user1)
              .redeemStablecoin(redeemAmount);
            const receipt = await tx.wait();
            return { redeemAmount, receipt };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const tokenBalance = await env.contracts.stablecoinToken.balanceOf(env.accounts.user1.address);
            expect(tokenBalance).to.equal(ethers.parseEther("750"));
            
            const [, stablecoinDebt] = await env.contracts.collateralManager.userPositions(env.accounts.user1.address);
            expect(stablecoinDebt).to.equal(ethers.parseEther("750"));
          }
        },
        {
          name: "Withdraw 0.5 ETH collateral",
          action: async (env: TestEnvironment) => {
            const withdrawAmount = ethers.parseEther("0.5");
            const balanceBefore = await ethers.provider.getBalance(env.accounts.user1.address);
            
            const tx = await env.contracts.collateralManager
              .connect(env.accounts.user1)
              .withdrawCollateral(withdrawAmount);
            const receipt = await tx.wait();
            
            const balanceAfter = await ethers.provider.getBalance(env.accounts.user1.address);
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            
            return { withdrawAmount, balanceBefore, balanceAfter, gasUsed };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const [collateralAmount] = await env.contracts.collateralManager.userPositions(env.accounts.user1.address);
            // After redeeming 250 stablecoins ($250), user gets back 0.125 ETH ($250/$2000)
            // So collateral goes from 2 ETH -> 1.875 ETH -> 1.375 ETH after 0.5 ETH withdrawal
            expect(collateralAmount).to.equal(ethers.parseEther("1.375"));
            
            // Verify ETH was received (accounting for gas)
            const expectedBalance = result.balanceBefore + result.withdrawAmount - result.gasUsed;
            const actualBalance = result.balanceAfter;
            const difference = actualBalance > expectedBalance ? 
              actualBalance - expectedBalance : expectedBalance - actualBalance;
            
            // Allow small difference due to gas estimation variations
            expect(difference).to.be.lessThan(ethers.parseEther("0.001"));
          }
        }
      ]
    },
    
    {
      name: "Liquidation Scenario",
      description: "User position becomes under-collateralized and gets liquidated",
      userStory: "As a liquidator, I want to liquidate under-collateralized positions to earn rewards",
      steps: [
        {
          name: "Set up risky position for user2",
          action: async (env: TestEnvironment) => {
            // Deposit collateral
            const depositAmount = ethers.parseEther("1.0");
            await env.contracts.collateralManager
              .connect(env.accounts.user2)
              .depositCollateral({ value: depositAmount });
            
            // Mint close to maximum
            const ethPrice = await env.contracts.priceOracle.getLatestPrice();
            const collateralValue = (BigInt(depositAmount.toString()) * BigInt(ethPrice[0].toString())) / BigInt(ethers.parseUnits("1", 8).toString());
            const maxMintable = (collateralValue * BigInt(10000)) / BigInt(15000);
            const riskMintAmount = (maxMintable * BigInt(95)) / BigInt(100);
            
            await env.contracts.collateralManager
              .connect(env.accounts.user2)
              .mintStablecoin(riskMintAmount);
            
            return { depositAmount, riskMintAmount };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const [collateralAmount, stablecoinDebt] = await env.contracts.collateralManager.userPositions(env.accounts.user2.address);
            expect(collateralAmount).to.equal(result.depositAmount);
            expect(stablecoinDebt).to.equal(result.riskMintAmount);
            
            const isLiquidatable = await env.contracts.collateralManager.isLiquidatable(env.accounts.user2.address);
            expect(isLiquidatable).to.be.false;
          }
        },
        {
          name: "Trigger price drop to make position liquidatable",
          action: async (env: TestEnvironment) => {
            const newPrice = ethers.parseUnits("1500", 8); // Drop from $2000 to $1500
            await env.contracts.mockAggregator.updateAnswer(newPrice);
            return { newPrice };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const isLiquidatable = await env.contracts.collateralManager.isLiquidatable(env.accounts.user2.address);
            expect(isLiquidatable).to.be.true;
            
            const currentPrice = await env.contracts.priceOracle.getLatestPrice();
            expect(currentPrice[0]).to.equal(result.newPrice);
          }
        },
        {
          name: "Prepare liquidator with stablecoins",
          action: async (env: TestEnvironment) => {
            // Give liquidator collateral and mint stablecoins
            await env.contracts.collateralManager
              .connect(env.accounts.liquidator)
              .depositCollateral({ value: ethers.parseEther("2.0") });
            
            const mintAmount = ethers.parseEther("1500");
            await env.contracts.collateralManager
              .connect(env.accounts.liquidator)
              .mintStablecoin(mintAmount);
            
            return { mintAmount };
          },
          validation: async (env: TestEnvironment, result: any) => {
            const balance = await env.contracts.stablecoinToken.balanceOf(env.accounts.liquidator.address);
            expect(balance).to.equal(result.mintAmount);
          }
        },
        {
          name: "Execute liquidation",
          action: async (env: TestEnvironment) => {
            const liquidatorBalanceBefore = await ethers.provider.getBalance(env.accounts.liquidator.address);
            const liquidatorTokensBefore = await env.contracts.stablecoinToken.balanceOf(env.accounts.liquidator.address);
            
            const tx = await env.contracts.collateralManager
              .connect(env.accounts.liquidator)
              .liquidate(env.accounts.user2.address);
            const receipt = await tx.wait();
            
            const liquidatorBalanceAfter = await ethers.provider.getBalance(env.accounts.liquidator.address);
            const liquidatorTokensAfter = await env.contracts.stablecoinToken.balanceOf(env.accounts.liquidator.address);
            
            return {
              liquidatorBalanceBefore,
              liquidatorBalanceAfter,
              liquidatorTokensBefore,
              liquidatorTokensAfter,
              receipt
            };
          },
          validation: async (env: TestEnvironment, result: any) => {
            // Verify liquidation event was emitted
            const events = result.receipt.logs.filter((log: any) => 
              log.topics[0] === env.contracts.collateralManager.interface.getEvent("PositionLiquidated")?.topicHash
            );
            expect(events.length).to.equal(1);
            
            // Verify liquidator received ETH (minus gas costs)
            const gasUsed = result.receipt.gasUsed * result.receipt.gasPrice;
            const netETHGain = result.liquidatorBalanceAfter - result.liquidatorBalanceBefore + gasUsed;
            expect(netETHGain).to.be.greaterThan(0);
            
            // Verify liquidator spent stablecoins
            expect(result.liquidatorTokensAfter).to.be.lessThan(result.liquidatorTokensBefore);
            
            // Verify user2's position was liquidated
            const [collateralAmount, stablecoinDebt] = await env.contracts.collateralManager.userPositions(env.accounts.user2.address);
            expect(collateralAmount).to.equal(0);
            expect(stablecoinDebt).to.equal(0);
          }
        }
      ]
    }
  ];
}