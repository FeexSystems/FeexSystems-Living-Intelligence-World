import { io, Socket } from 'socket.io-client';
import { fetchWsToken, getAuthSnapshot, subscribeAuthSnapshot } from '@/lib/auth-context';
import { useNotificationStore } from '@/store/notifications';
import '@/shared/api';

export interface DeploymentLog {
  id: string;
  timestamp: Date | string;
  level: string;
  message: string;
  stage?: string;
}

class DeploymentWebSocketClient {
  private socket: Socket | null = null;
  private isConnecting = false;
  private pendingDeployments = new Set<string>();

  connect() {
    if (this.socket?.connected || this.isConnecting) return;
    if (!getAuthSnapshot().isAuthenticated) return;
    this.isConnecting = true;

    const socketUrl = import.meta.env.PROD
      ? window.location.origin
      : (window.location.origin || 'http://localhost:8080');

    this.socket = io(socketUrl, {
      path: '/socket.io/deployments',
      auth: (cb) => {
        void fetchWsToken()
          .then((token) => cb(token ? { token } : {}))
          .catch(() => cb({}));
      },
      withCredentials: true,
      transports: ['websocket', 'polling'],
      timeout: 20000,
      forceNew: true
    });

    this.setupListeners();
  }

  private setupListeners() {
    if (!this.socket) return;

    this.socket.on('connect', () => {
      console.log('Deployment WebSocket connected');
      this.isConnecting = false;
      for (const deploymentId of this.pendingDeployments) {
        this.socket?.emit('subscribe:deployment', { deploymentId });
      }
    });

    this.socket.on('disconnect', () => {
      console.log('Deployment WebSocket disconnected');
    });

    this.socket.on('connect_error', (err) => {
      console.error('Deployment WebSocket connection error:', err);
      this.isConnecting = false;
    });

    // We can dispatch custom window events or use a store
    this.socket.on('deployment:status', (data) => {
      window.dispatchEvent(new CustomEvent('deployment:status', { detail: data }));
    });

    this.socket.on('deployment:progress', (data) => {
      window.dispatchEvent(new CustomEvent('deployment:progress', { detail: data }));
    });

    this.socket.on('deployment:log', (data) => {
      window.dispatchEvent(new CustomEvent('deployment:log', { detail: data }));
    });

    this.socket.on('deployment:complete', (data) => {
      window.dispatchEvent(new CustomEvent('deployment:complete', { detail: data }));
      
      const isSuccess = data.status === 'success';
      useNotificationStore.getState().addRealTimeNotification({
        type: isSuccess ? 'success' : 'error',
        title: `Deployment ${isSuccess ? 'Completed' : 'Failed'}`,
        message: `Deployment ${data.deploymentId} has ${data.status}`,
        category: 'deployment',
        priority: isSuccess ? 'medium' : 'high',
        actionUrl: `/dashboard/devops?deployment=${data.deploymentId}`,
        actionLabel: 'View Deployment'
      });
    });
  }

  subscribeToDeployment(deploymentId: string) {
    this.pendingDeployments.add(deploymentId);
    if (this.socket?.connected) {
      this.socket.emit('subscribe:deployment', { deploymentId });
    }
  }

  unsubscribeFromDeployment(deploymentId: string) {
    this.pendingDeployments.delete(deploymentId);
    if (this.socket?.connected) {
      this.socket.emit('unsubscribe:deployment', { deploymentId });
    }
  }
  
  subscribeToRepository(repositoryId: string) {
    if (this.socket?.connected) {
      this.socket.emit('subscribe:repository', { repositoryId });
    }
  }
  
  unsubscribeFromRepository(repositoryId: string) {
    if (this.socket?.connected) {
      this.socket.emit('unsubscribe:repository', { repositoryId });
    }
  }

  disconnect() {
    this.isConnecting = false;
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  clearPending() {
    this.pendingDeployments.clear();
  }
  
  get isConnected() {
    return this.socket?.connected || false;
  }
}

export const deploymentWebSocketClient = new DeploymentWebSocketClient();

// Connect immediately if already logged in
if (getAuthSnapshot().isAuthenticated) {
  deploymentWebSocketClient.connect();
}

subscribeAuthSnapshot((state) => {
  if (state.isAuthenticated) {
    deploymentWebSocketClient.connect();
  } else {
    deploymentWebSocketClient.clearPending();
    deploymentWebSocketClient.disconnect();
  }
});
