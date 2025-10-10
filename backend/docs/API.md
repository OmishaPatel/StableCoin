# Stablecoin System REST API Documentation

## Overview

The Stablecoin System REST API provides comprehensive access to user positions, system statistics, and real-time blockchain data. This API serves as the bridge between frontend applications and the underlying blockchain infrastructure.

## Base URL

```
http://localhost:3000/api
```

## Authentication

### API Key Authentication (Optional)

For enhanced features and higher rate limits, include an API key in your requests:

```http
X-API-Key: your-api-key-here
```

### Rate Limiting

- **Window**: 15 minutes
- **Limit**: 100 requests per IP per window
- **Headers**: Rate limit information is included in response headers

## Response Format

All API responses follow a consistent format:

```json
{
  "data": {
    // Response data
  },
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

### Error Response Format

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable error message",
    "details": ["Additional error details"],
    "timestamp": "2024-01-01T00:00:00.000Z",
    "path": "/api/endpoint"
  }
}
```

## User Endpoints

### Get User Position

Retrieve detailed position information for a specific user.

```http
GET /api/users/{address}
```

**Parameters:**
- `address` (path, required): Ethereum address (0x format, 40 characters)

**Response:**
```json
{
  "data": {
    "address": "0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6",
    "position": {
      "collateralAmount": "5.0",
      "collateralValueUSD": "10000.00",
      "stablecoinDebt": "6000.00",
      "collateralizationRatio": 166.67,
      "healthFactor": "1.111",
      "isActive": true,
      "lastUpdate": "2024-01-01T00:00:00.000Z"
    },
    "riskLevel": "medium",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

### Get User Balance Details

Retrieve comprehensive balance and borrowing capacity information.

```http
GET /api/users/{address}/balance
```

**Response:**
```json
{
  "data": {
    "address": "0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6",
    "balances": {
      "collateral": {
        "amount": "5.0",
        "valueUSD": "10000.00",
        "symbol": "ETH"
      },
      "debt": {
        "amount": "6000.00",
        "symbol": "SUSD"
      }
    },
    "borrowingCapacity": {
      "maxBorrowable": "6700.00",
      "currentDebt": "6000.00",
      "availableToBorrow": "700.00",
      "utilizationRate": "89.55"
    },
    "ratios": {
      "collateralizationRatio": 166.67,
      "loanToValue": "60.00"
    }
  }
}
```

### Get User Transaction History

Retrieve paginated transaction history for a user.

```http
GET /api/users/{address}/transactions
```

**Query Parameters:**
- `limit` (optional): Number of transactions to return (1-100, default: 20)
- `offset` (optional): Number of transactions to skip (default: 0)

**Response:**
```json
{
  "data": {
    "transactions": [
      {
        "id": 123,
        "txHash": "0x1234567890abcdef...",
        "type": "mint",
        "amount": "1000.00",
        "status": "confirmed",
        "blockNumber": 12345678,
        "timestamp": "2024-01-01T00:00:00.000Z",
        "gasUsed": 150000,
        "gasPrice": "20000000000"
      }
    ],
    "pagination": {
      "limit": 20,
      "offset": 0,
      "hasMore": true
    }
  }
}
```

### List Users

Retrieve a list of users with optional filtering.

```http
GET /api/users
```

**Query Parameters:**
- `limit` (optional): Number of users to return (1-100, default: 20)
- `offset` (optional): Number of users to skip (default: 0)
- `riskLevel` (optional): Filter by risk level (`high`, `medium`, `low`)
- `minCollateral` (optional): Minimum collateral amount filter

**Response:**
```json
{
  "data": {
    "users": [
      {
        "address": "0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6",
        "collateralAmount": "5.0",
        "stablecoinDebt": "6000.00",
        "collateralizationRatio": 166.67,
        "riskLevel": "medium",
        "lastUpdate": "2024-01-01T00:00:00.000Z",
        "isActive": true
      }
    ],
    "pagination": {
      "limit": 20,
      "offset": 0,
      "hasMore": false
    },
    "filters": {
      "riskLevel": null,
      "minCollateral": null
    }
  }
}
```

## System Endpoints

### Get System Statistics

Retrieve comprehensive system-wide statistics.

```http
GET /api/system/stats
```

**Response:**
```json
{
  "data": {
    "system": {
      "totalValueLocked": "50000000.00",
      "totalDebt": "30000000.00",
      "systemCollateralizationRatio": "166.67",
      "utilizationRate": "89.55"
    },
    "users": {
      "totalUsers": 1250,
      "activeUsers": 1100,
      "usersAtRisk": 45,
      "averageCollateralizationRatio": "185.50"
    },
    "transactions": {
      "totalTransactions": 15000,
      "pendingTransactions": 5,
      "failedTransactions": 150,
      "totalVolume": "100000000.00",
      "successRate": "99.00"
    },
    "blockchain": {
      "network": "hardhat",
      "chainId": "31337",
      "currentBlock": 12345678,
      "lastProcessedBlock": 12345675,
      "syncStatus": 3
    }
  }
}
```

### Get System Parameters

Retrieve current system configuration parameters.

```http
GET /api/system/parameters
```

**Response:**
```json
{
  "data": {
    "collateral": {
      "minimumCollateralizationRatio": 150,
      "liquidationThreshold": 120,
      "liquidationPenalty": 10,
      "maxLoanToValue": 67
    },
    "fees": {
      "mintingFee": 0.5,
      "redemptionFee": 0.5,
      "liquidationFee": 5
    },
    "limits": {
      "maxDebtPerUser": "1000000",
      "maxSystemDebt": "100000000",
      "minCollateralAmount": "0.1"
    },
    "oracle": {
      "priceUpdateInterval": 300,
      "maxPriceDeviation": 5,
      "emergencyPause": false
    }
  }
}
```

### Get Price Information

Retrieve current asset prices and ratios.

```http
GET /api/system/price
```

**Response:**
```json
{
  "data": {
    "ETH": {
      "price": "2000.00",
      "currency": "USD",
      "lastUpdate": "2024-01-01T00:00:00.000Z",
      "source": "chainlink_oracle"
    },
    "SUSD": {
      "price": "0.9950",
      "currency": "USD",
      "lastUpdate": "2024-01-01T00:00:00.000Z",
      "source": "internal_peg"
    },
    "ratios": {
      "ethToSusd": "2010.05"
    }
  }
}
```

### Get System Health

Retrieve detailed system health information.

```http
GET /api/system/health
```

**Response:**
```json
{
  "data": {
    "status": "healthy",
    "checks": {
      "database": true,
      "blockchain": true,
      "eventMonitoring": true
    },
    "metrics": {
      "uptime": 86400,
      "memory": {
        "rss": 50331648,
        "heapTotal": 20971520,
        "heapUsed": 15728640,
        "external": 1048576
      },
      "timestamp": "2024-01-01T00:00:00.000Z",
      "currentBlock": 12345678,
      "lastProcessedBlock": 12345675,
      "blocksBehind": 3
    }
  }
}
```

### Get Recent Activity

Retrieve recent system activity and transactions.

```http
GET /api/system/recent-activity
```

**Query Parameters:**
- `limit` (optional): Number of items to return (1-100, default: 20)

**Response:**
```json
{
  "data": {
    "recentTransactions": [
      {
        "txHash": "0x1234567890abcdef...",
        "type": "mint",
        "userAddress": "0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6",
        "amount": "1000.00",
        "status": "confirmed",
        "timestamp": "2024-01-01T00:00:00.000Z"
      }
    ],
    "recentUserActivity": [
      {
        "address": "0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6",
        "collateralAmount": "5.0",
        "stablecoinDebt": "6000.00",
        "collateralizationRatio": 166.67,
        "lastUpdate": "2024-01-01T00:00:00.000Z"
      }
    ]
  }
}
```

## Health Endpoints

### Basic Health Check

Simple health check endpoint for load balancers.

```http
GET /api/health
```

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2024-01-01T00:00:00.000Z",
  "uptime": 86400,
  "memory": {
    "rss": 50331648,
    "heapTotal": 20971520,
    "heapUsed": 15728640,
    "external": 1048576
  },
  "version": "1.0.0"
}
```

### Detailed Health Check

Comprehensive health check including external dependencies.

```http
GET /api/health/detailed
```

**Response:**
```json
{
  "status": "healthy",
  "checks": {
    "database": true,
    "blockchain": true
  },
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

## Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `VALIDATION_ERROR` | 400 | Request validation failed |
| `USER_NOT_FOUND` | 404 | User address not found |
| `NOT_FOUND` | 404 | Endpoint not found |
| `MISSING_API_KEY` | 401 | API key required but not provided |
| `INVALID_API_KEY` | 401 | Invalid API key provided |
| `AUTHENTICATION_REQUIRED` | 401 | Authentication required |
| `INSUFFICIENT_PERMISSIONS` | 403 | Insufficient permissions for operation |
| `RATE_LIMIT_EXCEEDED` | 429 | Rate limit exceeded |
| `INTERNAL_ERROR` | 500 | Internal server error |

## Risk Levels

User positions are categorized into risk levels based on collateralization ratio:

- **Critical**: < 120% (immediate liquidation risk)
- **High**: 120-149% (liquidation risk)
- **Medium**: 150-199% (moderate risk)
- **Low**: ≥ 200% (low risk)

## Pagination

All list endpoints support pagination with the following parameters:

- `limit`: Number of items to return (1-100, default: 20)
- `offset`: Number of items to skip (default: 0)

Pagination information is included in the response:

```json
{
  "pagination": {
    "limit": 20,
    "offset": 0,
    "hasMore": true
  }
}
```

## Examples

### cURL Examples

```bash
# Get user position
curl -X GET "http://localhost:3000/api/users/0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6"

# Get system stats with API key
curl -X GET "http://localhost:3000/api/system/stats" \
  -H "X-API-Key: demo-api-key-123"

# Get users at high risk
curl -X GET "http://localhost:3000/api/users?riskLevel=high&limit=10"
```

### JavaScript Examples

```javascript
// Using fetch API
const response = await fetch('http://localhost:3000/api/system/stats');
const data = await response.json();

// With authentication
const authResponse = await fetch('http://localhost:3000/api/users/0x123...', {
  headers: {
    'X-API-Key': 'demo-api-key-123'
  }
});

// Error handling
try {
  const response = await fetch('http://localhost:3000/api/users/invalid-address');
  if (!response.ok) {
    const error = await response.json();
    console.error('API Error:', error.error.message);
  }
} catch (error) {
  console.error('Network Error:', error);
}
```

## WebSocket Support (Future)

Real-time updates will be available via WebSocket connections:

```javascript
// Future WebSocket implementation
const ws = new WebSocket('ws://localhost:3000/ws');
ws.on('userUpdate', (data) => {
  console.log('User position updated:', data);
});
```

## SDK Support (Future)

Official SDKs will be available for:

- JavaScript/TypeScript
- Python
- Go
- Rust

## Support

For API support and questions:

- Documentation: `/docs/API.md`
- Health Status: `GET /api/health`
- System Status: `GET /api/system/health`