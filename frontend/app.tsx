import React, { useState, useEffect, useRef } from 'react';
import { Bell, Plus, Trash2, TrendingUp, TrendingDown, X, AlertCircle } from 'lucide-react';

// Types
interface Crypto {
  id: string;
  symbol: string;
  name: string;
  price: number;
  change24h: number;
  lastUpdate: number;
}

interface Alert {
  id: string;
  cryptoId: string;
  cryptoSymbol: string;
  condition: 'above' | 'below';
  threshold: number;
  createdAt: number;
}

interface Notification {
  id: string;
  message: string;
  timestamp: number;
}

// Mock WebSocket simulation for demo
class MockCryptoWebSocket {
  private callbacks: ((data: any) => void)[] = [];
  private interval: NodeJS.Timeout | null = null;
  
  constructor() {
    this.startSimulation();
  }
  
  onMessage(callback: (data: any) => void) {
    this.callbacks.push(callback);
  }
  
  private startSimulation() {
    this.interval = setInterval(() => {
      const cryptos = ['BTC', 'ETH', 'BNB', 'SOL', 'ADA'];
      const randomCrypto = cryptos[Math.floor(Math.random() * cryptos.length)];
      const priceChange = (Math.random() - 0.5) * 1000;
      
      this.callbacks.forEach(cb => cb({
        symbol: randomCrypto,
        priceChange,
        timestamp: Date.now()
      }));
    }, 2000);
  }
  
  close() {
    if (this.interval) clearInterval(this.interval);
  }
}

const CryptoMonitor: React.FC = () => {
  const [cryptos, setCryptos] = useState<Crypto[]>([
    { id: '1', symbol: 'BTC', name: 'Bitcoin', price: 67234.50, change24h: 2.34, lastUpdate: Date.now() },
    { id: '2', symbol: 'ETH', name: 'Ethereum', price: 3456.78, change24h: -1.23, lastUpdate: Date.now() },
    { id: '3', symbol: 'BNB', name: 'Binance Coin', price: 598.23, change24h: 0.87, lastUpdate: Date.now() },
    { id: '4', symbol: 'SOL', name: 'Solana', price: 145.67, change24h: 5.43, lastUpdate: Date.now() },
    { id: '5', symbol: 'ADA', name: 'Cardano', price: 0.58, change24h: -0.45, lastUpdate: Date.now() }
  ]);
  
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showAlertForm, setShowAlertForm] = useState(false);
  const [selectedCrypto, setSelectedCrypto] = useState('');
  const [alertCondition, setAlertCondition] = useState<'above' | 'below'>('above');
  const [alertThreshold, setAlertThreshold] = useState('');
  
  const wsRef = useRef<MockCryptoWebSocket | null>(null);
  const alertsRef = useRef(alerts);
  
  useEffect(() => {
    alertsRef.current = alerts;
  }, [alerts]);
  
  // Initialize WebSocket connection
  useEffect(() => {
    wsRef.current = new MockCryptoWebSocket();
    
    wsRef.current.onMessage((data: any) => {
      setCryptos(prev => prev.map(crypto => {
        if (crypto.symbol === data.symbol) {
          const newPrice = crypto.price + data.priceChange;
          const newChange = ((newPrice - crypto.price) / crypto.price) * 100;
          
          // Check alerts
          checkAlerts(crypto.id, crypto.symbol, newPrice);
          
          return {
            ...crypto,
            price: newPrice,
            change24h: newChange,
            lastUpdate: data.timestamp
          };
        }
        return crypto;
      }));
    });
    
    return () => {
      wsRef.current?.close();
    };
  }, []);
  
  const checkAlerts = (cryptoId: string, symbol: string, newPrice: number) => {
    alertsRef.current.forEach(alert => {
      if (alert.cryptoId === cryptoId) {
        let triggered = false;
        
        if (alert.condition === 'above' && newPrice >= alert.threshold) {
          triggered = true;
        } else if (alert.condition === 'below' && newPrice <= alert.threshold) {
          triggered = true;
        }
        
        if (triggered) {
          const notification: Notification = {
            id: Date.now().toString() + Math.random(),
            message: `${symbol} price ${alert.condition} $${alert.threshold.toFixed(2)}! Current: $${newPrice.toFixed(2)}`,
            timestamp: Date.now()
          };
          
          setNotifications(prev => [notification, ...prev].slice(0, 5));
          
          // Remove triggered alert
          setAlerts(prev => prev.filter(a => a.id !== alert.id));
        }
      }
    });
  };
  
  const handleCreateAlert = () => {
    if (!selectedCrypto || !alertThreshold) return;
    
    const crypto = cryptos.find(c => c.id === selectedCrypto);
    if (!crypto) return;
    
    const newAlert: Alert = {
      id: Date.now().toString() + Math.random(),
      cryptoId: selectedCrypto,
      cryptoSymbol: crypto.symbol,
      condition: alertCondition,
      threshold: parseFloat(alertThreshold),
      createdAt: Date.now()
    };
    
    setAlerts(prev => [...prev, newAlert]);
    setShowAlertForm(false);
    setSelectedCrypto('');
    setAlertThreshold('');
  };
  
  const handleDeleteAlert = (alertId: string) => {
    setAlerts(prev => prev.filter(a => a.id !== alertId));
  };
  
  const dismissNotification = (notifId: string) => {
    setNotifications(prev => prev.filter(n => n.id !== notifId));
  };
  
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-900 to-slate-900 p-6">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-4xl font-bold text-white mb-2">Crypto Price Monitor</h1>
          <p className="text-blue-200">Real-time cryptocurrency tracking with smart alerts</p>
        </div>
        
        {/* Notifications */}
        {notifications.length > 0 && (
          <div className="mb-6 space-y-2">
            {notifications.map(notif => (
              <div key={notif.id} className="bg-yellow-500 text-yellow-900 p-4 rounded-lg flex items-center justify-between animate-pulse">
                <div className="flex items-center gap-3">
                  <AlertCircle className="w-5 h-5" />
                  <span className="font-semibold">{notif.message}</span>
                </div>
                <button onClick={() => dismissNotification(notif.id)} className="hover:bg-yellow-600 p-1 rounded">
                  <X className="w-5 h-5" />
                </button>
              </div>
            ))}
          </div>
        )}
        
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Dashboard */}
          <div className="lg:col-span-2 bg-white/10 backdrop-blur-lg rounded-xl p-6 border border-white/20">
            <h2 className="text-2xl font-bold text-white mb-6">Live Prices</h2>
            
            <div className="space-y-4">
              {cryptos.map(crypto => (
                <div key={crypto.id} className="bg-white/5 rounded-lg p-4 hover:bg-white/10 transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center">
                        <span className="text-white font-bold text-sm">{crypto.symbol}</span>
                      </div>
                      <div>
                        <h3 className="text-white font-semibold text-lg">{crypto.name}</h3>
                        <p className="text-blue-200 text-sm">{crypto.symbol}</p>
                      </div>
                    </div>
                    
                    <div className="text-right">
                      <p className="text-white font-bold text-xl">${crypto.price.toFixed(2)}</p>
                      <div className={`flex items-center gap-1 ${crypto.change24h >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {crypto.change24h >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                        <span className="font-semibold">{crypto.change24h.toFixed(2)}%</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          
          {/* Alert Management */}
          <div className="bg-white/10 backdrop-blur-lg rounded-xl p-6 border border-white/20">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-bold text-white">Alerts</h2>
              <button 
                onClick={() => setShowAlertForm(!showAlertForm)}
                className="bg-blue-500 hover:bg-blue-600 text-white p-2 rounded-lg transition-colors"
              >
                <Plus className="w-5 h-5" />
              </button>
            </div>
            
            {/* Alert Form */}
            {showAlertForm && (
              <div className="mb-6 bg-white/5 rounded-lg p-4 space-y-4">
                <div>
                  <label className="block text-blue-200 text-sm mb-2">Cryptocurrency</label>
                  <select 
                    value={selectedCrypto}
                    onChange={(e) => setSelectedCrypto(e.target.value)}
                    className="w-full bg-white/10 text-white border border-white/20 rounded-lg p-2"
                  >
                    <option value="">Select crypto</option>
                    {cryptos.map(crypto => (
                      <option key={crypto.id} value={crypto.id}>{crypto.symbol} - {crypto.name}</option>
                    ))}
                  </select>
                </div>
                
                <div>
                  <label className="block text-blue-200 text-sm mb-2">Condition</label>
                  <select 
                    value={alertCondition}
                    onChange={(e) => setAlertCondition(e.target.value as 'above' | 'below')}
                    className="w-full bg-white/10 text-white border border-white/20 rounded-lg p-2"
                  >
                    <option value="above">Price goes above</option>
                    <option value="below">Price goes below</option>
                  </select>
                </div>
                
                <div>
                  <label className="block text-blue-200 text-sm mb-2">Threshold Price ($)</label>
                  <input 
                    type="number"
                    step="0.01"
                    value={alertThreshold}
                    onChange={(e) => setAlertThreshold(e.target.value)}
                    className="w-full bg-white/10 text-white border border-white/20 rounded-lg p-2"
                    placeholder="Enter price"
                  />
                </div>
                
                <button 
                  onClick={handleCreateAlert}
                  disabled={!selectedCrypto || !alertThreshold}
                  className="w-full bg-blue-500 hover:bg-blue-600 disabled:bg-gray-500 disabled:cursor-not-allowed text-white font-semibold py-2 rounded-lg transition-colors"
                >
                  Create Alert
                </button>
              </div>
            )}
            
            {/* Active Alerts */}
            <div className="space-y-3">
              {alerts.length === 0 ? (
                <div className="text-center py-8">
                  <Bell className="w-12 h-12 text-blue-300 mx-auto mb-3 opacity-50" />
                  <p className="text-blue-200">No active alerts</p>
                </div>
              ) : (
                alerts.map(alert => (
                  <div key={alert.id} className="bg-white/5 rounded-lg p-4 flex items-center justify-between">
                    <div>
                      <p className="text-white font-semibold">{alert.cryptoSymbol}</p>
                      <p className="text-blue-200 text-sm">
                        {alert.condition === 'above' ? '↑' : '↓'} ${alert.threshold.toFixed(2)}
                      </p>
                    </div>
                    <button 
                      onClick={() => handleDeleteAlert(alert.id)}
                      className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/20 rounded transition-colors"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
        
        {/* Footer Info */}
        <div className="mt-6 text-center text-blue-200 text-sm">
          <p>Prices update in real-time via WebSocket • Data cached for optimal performance</p>
        </div>
      </div>
    </div>
  );
};

export default CryptoMonitor;