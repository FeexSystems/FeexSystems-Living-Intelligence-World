import { io, Socket } from 'socket.io-client';
import { fetchWsToken, getAuthSnapshot, subscribeAuthSnapshot } from '@/lib/auth-context';

class TeamWebSocketClient {
  private socket: Socket | null = null;
  private isConnecting = false;
  private pendingTeams = new Set<string>();

  connect() {
    if (this.socket?.connected || this.isConnecting) return;
    if (!getAuthSnapshot().isAuthenticated) return;
    this.isConnecting = true;

    const socketUrl = import.meta.env.PROD
      ? window.location.origin
      : (window.location.origin || 'http://localhost:8080');

    this.socket = io(socketUrl, {
      path: '/socket.io/teams',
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
      console.log('Team WebSocket connected');
      this.isConnecting = false;
      for (const teamId of this.pendingTeams) {
        this.socket?.emit('subscribe:team', { teamId });
      }
    });

    this.socket.on('disconnect', () => {
      console.log('Team WebSocket disconnected');
    });

    this.socket.on('connect_error', (err) => {
      console.error('Team WebSocket connection error:', err);
      this.isConnecting = false;
    });

    this.socket.on('team:activity', (data) => {
      window.dispatchEvent(new CustomEvent('team:activity', { detail: data }));
    });

    this.socket.on('team:presence:joined', (data) => {
      window.dispatchEvent(new CustomEvent('team:presence:joined', { detail: data }));
    });

    this.socket.on('team:presence:left', (data) => {
      window.dispatchEvent(new CustomEvent('team:presence:left', { detail: data }));
    });
  }

  subscribeToTeam(teamId: string) {
    this.pendingTeams.add(teamId);
    if (this.socket?.connected) {
      this.socket.emit('subscribe:team', { teamId });
    }
  }

  unsubscribeFromTeam(teamId: string) {
    this.pendingTeams.delete(teamId);
    if (this.socket?.connected) {
      this.socket.emit('unsubscribe:team', { teamId });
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
    this.pendingTeams.clear();
  }
  
  get isConnected() {
    return this.socket?.connected || false;
  }
}

export const teamWebSocketClient = new TeamWebSocketClient();

// Connect immediately if already logged in
if (getAuthSnapshot().isAuthenticated) {
  teamWebSocketClient.connect();
}

subscribeAuthSnapshot((state) => {
  if (state.isAuthenticated) {
    teamWebSocketClient.connect();
  } else {
    teamWebSocketClient.clearPending();
    teamWebSocketClient.disconnect();
  }
});
