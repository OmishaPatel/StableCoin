import { Request, Response, NextFunction } from 'express';
import { config } from '../config';

interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    role: string;
  };
}

/**
 * Basic API key authentication middleware
 */
export const apiKeyAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const apiKey = req.headers['x-api-key'] as string;
  
  const validApiKeys = process.env.API_KEYS?.split(',') || ['demo-api-key-123'];
  
  if (!apiKey) {
    res.status(401).json({
      error: {
        code: 'MISSING_API_KEY',
        message: 'API key is required. Include X-API-Key header.',
        timestamp: new Date().toISOString(),
      },
    });
    return;
  }

  if (!validApiKeys.includes(apiKey)) {
    res.status(401).json({
      error: {
        code: 'INVALID_API_KEY',
        message: 'Invalid API key provided.',
        timestamp: new Date().toISOString(),
      },
    });
    return;
  }

  req.user = {
    id: 'api-user',
    role: 'read-only',
  };

  next();
};

/**
 * Optional authentication - allows both authenticated and unauthenticated access
 * Useful for public endpoints that provide additional data for authenticated users
 */
export const optionalAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const apiKey = req.headers['x-api-key'] as string;
  
  if (apiKey) {
    const validApiKeys = process.env.API_KEYS?.split(',') || ['demo-api-key-123'];
    
    if (validApiKeys.includes(apiKey)) {
      req.user = {
        id: 'api-user',
        role: 'read-only',
      };
    }
  }

  next();
};

/**
 * Role-based access control middleware
 */
export const requireRole = (requiredRole: string) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required for this endpoint.',
          timestamp: new Date().toISOString(),
        },
      });
      return;
    }

    if (req.user.role !== requiredRole && req.user.role !== 'admin') {
      res.status(403).json({
        error: {
          code: 'INSUFFICIENT_PERMISSIONS',
          message: `Role '${requiredRole}' required for this endpoint.`,
          timestamp: new Date().toISOString(),
        },
      });
      return;
    }

    next();
  };
};