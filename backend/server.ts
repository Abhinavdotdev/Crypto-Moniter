// server.ts
import express, { Request, Response } from 'express';
import { createServer } from 'http';
import { Server, Socket } from 'socket.io';
import Redis from 'ioredis';
import axios from 'axios';
import cors from 'cors';
import cron from 'node-cron';

// Types
interface CryptoPrice {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_24h: number;
  last_updated: string;
}

interface Alert {
  id: string;
  userId: string;
  cryptoId: string;
  cryptoSymbol: string;
  condition: 'above' | 'below';
  threshold: number;
  createdAt: number;
  isActive: boolean;
}

interface User {
  id: string;
  socketId: string;
}

// Configuration
const PORT = process.env.PORT || 3001;
const COINGECKO_API = 'https://api.coingecko.com/api/v3';
const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');

// Initialize Express
const app = express();
const httpServer = createServer(app);

// Initialize Socket.io
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    methods: ['GET', 'POST'],
  },
});

// Initialize Redis
const redis = new Redis({
  host: REDIS_HOST,
  port: REDIS_PORT,
  retryStrategy: (times) => {
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
});

// Middleware
app.use(cors());
app.use(express.json());

// In-memory store for connected users (in production, use Redis)
const connectedUsers = new Map<string, User>();

// ==================== COINGECKO API INTEGRATION ====================

/**
 * Fetch cryptocurrency prices from CoinGecko API
 */
async function fetchCryptoPrices(): Promise<CryptoPrice[]> {
  try {
    const cryptoIds = ['bitcoin', 'ethereum', 'binancecoin', 'solana', 'cardano'];
    
    const response = await axios.get(`${COINGECKO_API}/coins/markets`, {
      params: {
        vs_currency: 'usd',
        ids: cryptoIds.join(','),
        order: 'market_cap_desc',
        sparkline: false,
        price_change_percentage: '24h',
      },
    });

    return response.data.map((crypto: any) => ({
      id: crypto.id,
      symbol: crypto.symbol.toUpperCase(),
      name: crypto.name,
      current_price: crypto.current_price,
      price_change_percentage_24h: crypto.price_change_percentage_24h || 0,
      last_updated: crypto.last_updated,
    }));
  } catch (error) {
    console.error('Error fetching crypto prices:', error);
    throw error;
  }
}

/**
 * Fetch single cryptocurrency price
 */
async function fetchSingleCryptoPrice(cryptoId: string): Promise<number> {
  try {
    const response = await axios.get(`${COINGECKO_API}/simple/price`, {
      params: {
        ids: cryptoId,
        vs_currencies: 'usd',
      },
    });

    return response.data[cryptoId]?.usd || 0;
  } catch (error) {
    console.error(`Error fetching price for ${cryptoId}:`, error);
    throw error;
  }
}

// ==================== REDIS CACHING ====================

/**
 * Cache cryptocurrency prices in Redis with 30 second TTL
 */
async function cacheCryptoPrices(prices: CryptoPrice[]): Promise<void> {
  const pipeline = redis.pipeline();

  for (const crypto of prices) {
    const key = `price:${crypto.id}`;
    pipeline.setex(key, 30, JSON.stringify(crypto));
  }

  // Store all prices together for quick retrieval
  pipeline.setex('prices:all', 30, JSON.stringify(prices));

  await pipeline.exec();
  console.log('Prices cached successfully');
}

/**
 * Get cached cryptocurrency prices from Redis
 */
async function getCachedPrices(): Promise<CryptoPrice[] | null> {
  try {
    const cached = await redis.get('prices:all');
    return cached ? JSON.parse(cached) : null;
  } catch (error) {
    console.error('Error getting cached prices:', error);
    return null;
  }
}

/**
 * Get single cached cryptocurrency price
 */
async function getCachedPrice(cryptoId: string): Promise<CryptoPrice | null> {
  try {
    const cached = await redis.get(`price:${cryptoId}`);
    return cached ? JSON.parse(cached) : null;
  } catch (error) {
    console.error(`Error getting cached price for ${cryptoId}:`, error);
    return null;
  }
}

// ==================== ALERT MANAGEMENT ====================

/**
 * Save alert to Redis
 */
async function saveAlert(alert: Alert): Promise<void> {
  const key = `alert:${alert.id}`;
  await redis.setex(key, 86400, JSON.stringify(alert)); // 24 hour TTL

  // Add to user's alert set
  await redis.sadd(`user:${alert.userId}:alerts`, alert.id);
}

/**
 * Get all alerts for a user
 */
async function getUserAlerts(userId: string): Promise<Alert[]> {
  const alertIds = await redis.smembers(`user:${userId}:alerts`);
  const alerts: Alert[] = [];

  for (const alertId of alertIds) {
    const alertData = await redis.get(`alert:${alertId}`);
    if (alertData) {
      alerts.push(JSON.parse(alertData));
    }
  }

  return alerts.filter((a) => a.isActive);
}

/**
 * Get all active alerts from Redis
 */
async function getAllActiveAlerts(): Promise<Alert[]> {
  const keys = await redis.keys('alert:*');
  const alerts: Alert[] = [];

  for (const key of keys) {
    const alertData = await redis.get(key);
    if (alertData) {
      const alert = JSON.parse(alertData);
      if (alert.isActive) {
        alerts.push(alert);
      }
    }
  }

  return alerts;
}

/**
 * Delete an alert
 */
async function deleteAlert(alertId: string, userId: string): Promise<void> {
  await redis.del(`alert:${alertId}`);
  await redis.srem(`user:${userId}:alerts`, alertId);
}

/**
 * Check alerts against current prices and trigger notifications
 */
async function checkAlerts(prices: CryptoPrice[]): Promise<void> {
  const alerts = await getAllActiveAlerts();

  for (const alert of alerts) {
    const crypto = prices.find((p) => p.id === alert.cryptoId);
    if (!crypto) continue;

    let triggered = false;

    if (alert.condition === 'above' && crypto.current_price >= alert.threshold) {
      triggered = true;
    } else if (alert.condition === 'below' && crypto.current_price <= alert.threshold) {
      triggered = true;
    }

    if (triggered) {
      // Send notification via WebSocket
      const user = Array.from(connectedUsers.values()).find((u) => u.id === alert.userId);
      
      if (user) {
        io.to(user.socketId).emit('alert-triggered', {
          alertId: alert.id,
          message: `${alert.cryptoSymbol} price ${alert.condition} $${alert.threshold.toFixed(
            2
          )}! Current: $${crypto.current_price.toFixed(2)}`,
          crypto: {
            symbol: crypto.symbol,
            price: crypto.current_price,
          },
          timestamp: Date.now(),
        });
      }

      // Deactivate the alert
      alert.isActive = false;
      await saveAlert(alert);
    }
  }
}

// ==================== SCHEDULED TASKS ====================

/**
 * Update prices and cache them - runs every 30 seconds
 */
async function updatePricesTask(): Promise<void> {
  try {
    console.log('Fetching latest crypto prices...');
    const prices = await fetchCryptoPrices();
    
    // Cache prices in Redis
    await cacheCryptoPrices(prices);
    
    // Check alerts
    await checkAlerts(prices);
    
    // Broadcast prices to all connected clients
    io.emit('price-update', prices);
    
    console.log('Prices updated and broadcasted');
  } catch (error) {
    console.error('Error in update prices task:', error);
  }
}

// Schedule price updates every 30 seconds
cron.schedule('*/30 * * * * *', updatePricesTask);

// Initial price fetch on startup
updatePricesTask();

// ==================== REST API ENDPOINTS ====================

/**
 * GET /api/prices - Get all cryptocurrency prices
 */
app.get('/api/prices', async (req: Request, res: Response) => {
  try {
    // Try to get from cache first
    let prices = await getCachedPrices();

    // If not in cache, fetch from API
    if (!prices) {
      prices = await fetchCryptoPrices();
      await cacheCryptoPrices(prices);
    }

    res.json({ success: true, data: prices });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch prices' });
  }
});

/**
 * GET /api/prices/:cryptoId - Get single cryptocurrency price
 */
app.get('/api/prices/:cryptoId', async (req: Request, res: Response) => {
  try {
    const { cryptoId } = req.params;

    // Try cache first
    let crypto = await getCachedPrice(cryptoId);

    // If not in cache, fetch from API
    if (!crypto) {
      const price = await fetchSingleCryptoPrice(cryptoId);
      crypto = {
        id: cryptoId,
        symbol: cryptoId.toUpperCase(),
        name: cryptoId,
        current_price: price,
        price_change_percentage_24h: 0,
        last_updated: new Date().toISOString(),
      };
    }

    res.json({ success: true, data: crypto });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch price' });
  }
});

/**
 * POST /api/alerts - Create a new alert
 */
app.post('/api/alerts', async (req: Request, res: Response) => {
  try {
    const { userId, cryptoId, cryptoSymbol, condition, threshold } = req.body;

    if (!userId || !cryptoId || !condition || threshold === undefined) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const alert: Alert = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      userId,
      cryptoId,
      cryptoSymbol,
      condition,
      threshold: parseFloat(threshold),
      createdAt: Date.now(),
      isActive: true,
    };

    await saveAlert(alert);

    res.json({ success: true, data: alert });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to create alert' });
  }
});

/**
 * GET /api/alerts/:userId - Get all alerts for a user
 */
app.get('/api/alerts/:userId', async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const alerts = await getUserAlerts(userId);

    res.json({ success: true, data: alerts });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch alerts' });
  }
});

/**
 * DELETE /api/alerts/:alertId - Delete an alert
 */
app.delete('/api/alerts/:alertId', async (req: Request, res: Response) => {
  try {
    const { alertId } = req.params;
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ success: false, error: 'userId required' });
    }

    await deleteAlert(alertId, userId);

    res.json({ success: true, message: 'Alert deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete alert' });
  }
});

/**
 * GET /api/health - Health check endpoint
 */
app.get('/api/health', async (req: Request, res: Response) => {
  try {
    await redis.ping();
    res.json({ 
      success: true, 
      message: 'Server is healthy',
      redis: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: 'Redis connection failed' 
    });
  }
});

// ============ WEBSOCKET HANDLERS ==============

io.on('connection', (socket: Socket) => {
  console.log(`Client connected: ${socket.id}`);

  // Handle user registration
  socket.on('register', async (data: { userId: string }) => {
    const { userId } = data;
    
    connectedUsers.set(userId, {
      id: userId,
      socketId: socket.id,
    });

    console.log(`User registered: ${userId}`);

    // Send current prices immediately
    const prices = await getCachedPrices();
    if (prices) {
      socket.emit('price-update', prices);
    }

    // Send user's alerts
    const alerts = await getUserAlerts(userId);
    socket.emit('alerts-update', alerts);
  });

  // Handle alert creation via WebSocket
  socket.on('create-alert', async (data: Omit<Alert, 'id' | 'createdAt' | 'isActive'>) => {
    try {
      const alert: Alert = {
        ...data,
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: Date.now(),
        isActive: true,
      };

      await saveAlert(alert);
      socket.emit('alert-created', { success: true, data: alert });
    } catch (error) {
      socket.emit('alert-created', { success: false, error: 'Failed to create alert' });
    }
  });

  // Handle alert deletion via WebSocket
  socket.on('delete-alert', async (data: { alertId: string; userId: string }) => {
    try {
      await deleteAlert(data.alertId, data.userId);
      socket.emit('alert-deleted', { success: true, alertId: data.alertId });
    } catch (error) {
      socket.emit('alert-deleted', { success: false, error: 'Failed to delete alert' });
    }
  });

  // Handle disconnection
  socket.on('disconnect', () => {
    // Remove user from connected users
    for (const [userId, user] of connectedUsers.entries()) {
      if (user.socketId === socket.id) {
        connectedUsers.delete(userId);
        console.log(`User disconnected: ${userId}`);
        break;
      }
    }
    console.log(`Client disconnected: ${socket.id}`);
  });
});

// ==========SERVER ====================

httpServer.listen(PORT, () => {
  console.log(`

    Crypto Price Monitor Backend Server Started          
    Server running on port ${PORT}                          
    Redis: ${REDIS_HOST}:${REDIS_PORT}                        
    CoinGecko API: Active                                
   Price updates: Every 30 seconds                      

  `);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing server...');
  httpServer.close();
  await redis.quit();
  process.exit(0);
});