# Collateralized Stablecoin System

A production-grade DeFi protocol implementing a collateralized stablecoin system similar to MakerDAO's DAI. Users deposit ETH as collateral to mint USD-pegged stablecoins (SUSD), with automated liquidation mechanisms to maintain system solvency.

## 🎯 Overview

This project demonstrates a complete DeFi application stack:
- **Smart Contracts**: Solidity contracts deployed on Ethereum (Sepolia testnet)
- **Price Oracles**: Real-time ETH/USD pricing via Chainlink
- **Backend Service**: Node.js/TypeScript event monitoring and REST API
- **Database**: PostgreSQL for position tracking and analytics

### Key Features

- **Over-Collateralization**: 150% minimum collateralization ratio protects against ETH price volatility
- **Automated Liquidations**: Incentivized liquidation mechanism keeps the system solvent
- **Real-Time Price Feeds**: Chainlink oracle integration for accurate ETH/USD pricing
- **Event-Driven Architecture**: Backend synchronizes with blockchain events in real-time
- **Security-First Design**: Reentrancy guards, access control, pausable functionality
- **Production Patterns**: Industry-standard patterns used by Aave, Compound, and MakerDAO

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        User Wallet                          │
└────────────────────┬────────────────────────────────────────┘
                     │
                     ▼
┌─────────────────────────────────────────────────────────────┐
│              Smart Contracts (Sepolia Testnet)              │
├─────────────────────────────────────────────────────────────┤
│  CollateralManager    │  Deposits, minting, withdrawals     │
│  LiquidationEngine    │  Liquidates risky positions         │
│  PriceOracle          │  Real ETH prices from Chainlink     │
│  StablecoinToken      │  ERC-20 stablecoin (SUSD)           │
└────────────────────┬────────────────────────────────────────┘
                     │ Events emitted to blockchain
                     ▼
┌─────────────────────────────────────────────────────────────┐
│           Backend Service (Node.js + PostgreSQL)            │
├─────────────────────────────────────────────────────────────┤
│  EventMonitorService  │  Listens to blockchain events       │
│  DatabaseService      │  Stores positions & transactions    │
│  REST API             │  Query positions & system stats     │
└─────────────────────────────────────────────────────────────┘
```

## 📋 Smart Contracts

### StablecoinToken.sol
ERC-20 compliant stablecoin with controlled minting/burning:
- Role-based access control (MINTER_ROLE, BURNER_ROLE, PAUSER_ROLE)
- Emergency pause functionality
- 18 decimal precision matching ETH

### CollateralManager.sol
Core contract managing collateralized debt positions (CDPs):
- Deposit ETH as collateral
- Mint stablecoins against collateral (150% minimum ratio)
- Redeem stablecoins for ETH
- Withdraw excess collateral
- Reentrancy protection and access control

### LiquidationEngine.sol
Handles liquidation of under-collateralized positions:
- Partial liquidation support (max 50% per transaction)
- 10% liquidation penalty (paid by borrower)
- 5% liquidator incentive (discount for liquidators)
- MEV protection through proper ordering

### PriceOracle.sol
Chainlink integration for reliable price feeds:
- Real-time ETH/USD pricing
- Price freshness validation (1-hour maximum age)
- Fallback mechanism for oracle failures
- Price deviation detection

## 🚀 Getting Started

### Prerequisites

- Node.js v18+ and npm
- Hardhat for smart contract development
- PostgreSQL database (for backend)
- Infura or Alchemy RPC endpoint
- Sepolia testnet ETH (from faucet)

### Installation

1. **Clone the repository**
```bash
git clone https://github.com/OmishaPatel/StableCoin.git
cd stablecoin
```

2. **Install dependencies**
```bash
# Install root dependencies
npm install

# Install backend dependencies
cd backend
npm install
cd ..
```

3. **Configure environment variables**
```bash
# Root .env file
cp .env.example .env
# Edit .env with your values:
# - SEPOLIA_RPC_URL
# - PRIVATE_KEY
# - ETHERSCAN_API_KEY

# Backend .env file
cp backend/.env.example backend/.env
# Edit backend/.env with your values:
# - DATABASE_URL
# - RPC_URL
# - Contract addresses (after deployment)
```

4. **Set up database**
```bash
cd backend
npm run migrate
cd ..
```

### Deployment

#### Deploy to Sepolia Testnet

```bash
# Compile contracts
npm run compile

# Deploy complete system
npx hardhat run scripts/deploy-local-system.ts --network sepolia

# Deployment addresses will be saved to deployments/sepolia-deployment.json
```

#### Deploy to Local Hardhat Network

```bash
# Terminal 1: Start local node
npm run node

# Terminal 2: Deploy contracts
npm run deploy:localhost
```


## 📊 Usage Examples

### Deposit Collateral and Mint Stablecoins

```typescript
// Deposit 1 ETH as collateral
await collateralManager.depositCollateral({ value: ethers.parseEther("1.0") });

// Mint 1000 SUSD (assuming ETH price is $2000)
// Max mintable = (1 ETH * $2000) / 1.5 = $1333
await collateralManager.mintStablecoin(ethers.parseEther("1000"));
```

### Check Position Health

```typescript
// Get collateralization ratio
const ratio = await collateralManager.getCollateralizationRatio(userAddress);
console.log(`Collateralization ratio: ${ratio / 100}%`);

// Check if liquidatable
const isLiquidatable = await collateralManager.isLiquidatable(userAddress);
```

### Liquidate Under-Collateralized Position

```typescript
// Liquidate a risky position
await liquidationEngine.liquidate(borrowerAddress, ethers.parseEther("500"));
```

## 🔧 Backend API

### Start Backend Service

```bash
cd backend
npm run dev
```

### API Endpoints

#### Get User Position
```bash
GET /api/users/:address

Response:
{
  "success": true,
  "data": {
    "address": "0x...",
    "position": {
      "collateralAmount": "1.0",
      "collateralValueUSD": "2000.00",
      "stablecoinDebt": "1000.0",
      "collateralizationRatio": "200.00",
      "healthFactor": "1.33",
      "riskLevel": "low"
    }
  }
}
```

#### Get System Statistics
```bash
GET /api/system/stats

Response:
{
  "success": true,
  "data": {
    "totalValueLocked": "10.5",
    "totalValueLockedUSD": "21000.00",
    "totalDebt": "14000.0",
    "systemCollateralizationRatio": "150.00",
    "activeUsers": 15,
    "ethPrice": "2000.00"
  }
}
```

#### Health Check
```bash
GET /api/health

Response:
{
  "status": "healthy",
  "timestamp": "2024-10-31T12:00:00.000Z",
  "services": {
    "database": "connected",
    "blockchain": "connected",
    "eventMonitor": "running"
  }
}
```

## 📜 Scripts

### Deployment Scripts

- `deploy-local-system.ts` - Deploy complete system to local/testnet
- `deploy-testnet.ts` - Deploy to Sepolia with verification
- `setup-roles.ts` - Configure access control roles

### Utility Scripts

- `check-system-status.ts` - Display current system state
- `close-position.ts` - Close a user's position
- `test-comprehensive-e2e.ts` - Run comprehensive E2E tests

### Example: Check System Status

```bash
npx hardhat run scripts/check-system-status.ts --network sepolia
```

Output:
```
=== Stablecoin System Status ===
Total Collateral: 10.5 ETH
Total Debt: 14000 SUSD
System Collateralization Ratio: 150%
Active Users: 15
ETH Price: $2000.00
```

## 🔐 Security Features

### Smart Contract Security

- **Reentrancy Guards**: Protection against reentrancy attacks
- **Access Control**: Role-based permissions (OpenZeppelin)
- **Pausable**: Emergency pause functionality
- **Checks-Effects-Interactions**: Proper state update ordering
- **Input Validation**: Comprehensive parameter validation
- **Custom Errors**: Gas-efficient error handling

### Oracle Security

- **Price Freshness**: Rejects stale price data (>1 hour old)
- **Reasonable Bounds**: Validates prices within expected ranges
- **Fallback Mechanism**: Manual price override for emergencies
- **Multiple Validation Layers**: Prevents oracle manipulation

## 🔗 Links

- [Hardhat Documentation](https://hardhat.org/docs)
- [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts)
- [Chainlink Price Feeds](https://docs.chain.link/data-feeds)
- [Ethers.js Documentation](https://docs.ethers.org)
- [MakerDAO Documentation](https://docs.makerdao.com)

**Built with ❤️ for learning DeFi development**
