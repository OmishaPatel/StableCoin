import { Request, Response, NextFunction } from 'express';
import winston from 'winston';
import { config } from '../config';

// Create Winston logger instance
const baseLogger = winston.createLogger({
  level: config.logging.level,
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'stablecoin-backend' },
  transports: [
    // Write all logs with importance level of `error` or less to `error.log`
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    // Write all logs with importance level of `info` or less to `combined.log`
    new winston.transports.File({ filename: config.logging.file }),
  ],
});

if (config.environment !== 'production') {
  baseLogger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.simple()
    )
  }));
}

/**
 * Logger class that provides contextual logging
 * Compatible with both Winston and simple console logging patterns
 */
export class Logger {
  private context: string;
  private logger: winston.Logger;

  constructor(context: string = 'App') {
    this.context = context;
    this.logger = baseLogger.child({ context });
  }

  debug(message: string, ...args: any[]): void {
    this.logger.debug(message, { args });
  }

  info(message: string, ...args: any[]): void {
    this.logger.info(message, { args });
  }

  warn(message: string, ...args: any[]): void {
    this.logger.warn(message, { args });
  }

  error(message: string, ...args: any[]): void {
    this.logger.error(message, { args });
  }

  setContext(context: string): void {
    this.context = context;
    this.logger = baseLogger.child({ context });
  }
}

// Express middleware for request logging
export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  
  res.on('finish', () => {
    const duration = Date.now() - start;
    baseLogger.info('HTTP Request', {
      method: req.method,
      url: req.url,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      userAgent: req.get('User-Agent'),
      ip: req.ip,
    });
  });
  
  next();
};

// Export both the base logger and the Logger class
export { baseLogger as logger };
export default Logger;