import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { DatabaseConfig } from './config/database';
import { requestLogger } from './middleware/logger';
import { errorHandler } from './middleware/errorHandler';
import { healthRoutes } from './routes/health';
import { userRoutes } from './routes/users';
import { systemRoutes } from './routes/system';
import { startEventMonitoring } from './config/eventMonitor';
import { BlockchainConfig } from './config/blockchain';

class StablecoinBackend {
  private app: express.Application;
  private server: any;
  private eventMonitor: any;
  private blockchainService: any;

  constructor() {
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  private setupMiddleware(): void {
    // Security middleware
    this.app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", "data:", "https:"],
        },
      },
    }));

    // CORS configuration for frontend access
    this.app.use(cors({
      origin: config.cors.allowedOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }));

    // Rate limiting to prevent abuse
    const limiter = rateLimit({
      windowMs: config.rateLimit.windowMs,
      max: config.rateLimit.maxRequests,
      message: 'Too many requests from this IP, please try again later.',
      standardHeaders: true,
      legacyHeaders: false,
    });
    this.app.use(limiter);

    // Body parsing middleware
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true }));

    // Logging middleware
    this.app.use(requestLogger);
  }

  private setupRoutes(): void {
    // API routes
    this.app.use('/api/health', healthRoutes);
    this.app.use('/api/users', userRoutes);
    this.app.use('/api/system', systemRoutes);

    // Root endpoint
    this.app.get('/', (req, res) => {
      res.json({
        message: 'Stablecoin Backend API',
        version: '1.0.0',
        status: 'running',
        timestamp: new Date().toISOString(),
      });
    });

    // 404 handler
    this.app.use('*', (req, res) => {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Endpoint not found',
          path: req.originalUrl,
        },
      });
    });
  }

  private setupErrorHandling(): void {
    this.app.use(errorHandler);
  }

  public async start(): Promise<void> {
    try {
      // Test database connection
      const db = DatabaseConfig.getInstance();
      await db.query('SELECT NOW()');
      console.log('✅ Database connection established');
      // Initialize blockchain service
      try {
        this.blockchainService = BlockchainConfig.getBlockchainService();
        console.log('🔗 Blockchain service initialized');
        
        // Test oracle connection
        const priceData = await this.blockchainService.getCurrentPrice();
        console.log(`📊 Oracle connected - ETH price: $${priceData.price}`);
      } catch (error) {
        console.warn('⚠️ Blockchain service initialization failed:', error);
      }
      // Start EventMonitor if contract addresses are configured
      if (process.env.COLLATERAL_MANAGER_ADDRESS && process.env.LIQUIDATION_ENGINE_ADDRESS) {
        try {
          this.eventMonitor = await startEventMonitoring();
          console.log('🔍 Event monitoring started');
        } catch (error) {
          console.warn('⚠️ Event monitoring failed to start:', error);
        }
      } else {
        console.log('⏳ Event monitoring disabled - contract addresses not configured');
      }

      // Start server
      const port = config.server.port;
      this.server = this.app.listen(port, () => {
        console.log(`🚀 Server running on port ${port}`);
        console.log(`📊 Environment: ${config.environment}`);
        console.log(`🔗 Blockchain network: ${config.blockchain.network}`);
      });

      // Graceful shutdown handling
      process.on('SIGTERM', () => this.shutdown());
      process.on('SIGINT', () => this.shutdown());

    } catch (error) {
      console.error('❌ Failed to start server:', error);
      process.exit(1);
    }
  }

  private async shutdown(): Promise<void> {
    console.log('🛑 Shutting down server...');
    
    // Stop event monitor
    if (this.eventMonitor) {
      await this.eventMonitor.stop();
      console.log('🔍 Event monitoring stopped');
    }

        // Close blockchain service
    if (this.blockchainService) {
      await BlockchainConfig.closeConnections();
      console.log('🔗 Blockchain service closed');
    }
    
    if (this.server) {
      this.server.close();
    }
    
    await DatabaseConfig.close();
    console.log('✅ Server shutdown complete');
    process.exit(0);
  }
}

// Start the application
const backend = new StablecoinBackend();
backend.start().catch(console.error);
