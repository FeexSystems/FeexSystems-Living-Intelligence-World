import dotenv from 'dotenv';
// Load .env BEFORE any module constructs clients from process.env.
// (Prisma instantiates at import time; server/index.ts only calls
// dotenv.config() inside createServer(), which is too late.)
dotenv.config();

import { startServer as startCoreServer, api } from './index';
import { disconnectDatabase } from './lib/database';
import { disconnectRedis } from './lib/redis';
import { evidenceIngestQueue } from './lib/services/evidence/evidence-ingest-queue';

export { api };

async function startServer() {
  try {
    // Delegate to core startServer() with deferred infra init so health probes
    // succeed immediately while all 5 WebSocket servers and evidenceIngestQueue
    // are attached identically to server/index.ts.
    const server = await startCoreServer({ deferInfraInit: true });

    // Graceful shutdown handling
    const gracefulShutdown = async (signal: string) => {
      console.log(`\n🛑 Received ${signal}. Starting graceful shutdown...`);
      evidenceIngestQueue.stop();

      server.close(async () => {
        console.log('🔌 HTTP server closed');
        
        try {
          await disconnectDatabase();
          await disconnectRedis();
          console.log('✅ Graceful shutdown completed');
          process.exit(0);
        } catch (error) {
          console.error('❌ Error during shutdown:', error);
          process.exit(1);
        }
      });

      // Force shutdown after 10 seconds
      setTimeout(() => {
        console.error('⚠️ Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    // Handle shutdown signals
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    
    // Handle uncaught exceptions and unhandled rejections without crashing the entire container
    process.on('uncaughtException', (error) => {
      console.error('💥 Uncaught Exception (handled):', error);
    });

    process.on('unhandledRejection', (reason, promise) => {
      console.error('💥 Unhandled Rejection at (handled):', promise, 'reason:', reason);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
}

function isMainModule(): boolean {
  // If running inside Cloud Functions, Cloud Run, Functions Framework, or Firebase CLI analysis,
  // do NOT start the standalone HTTP listener (the exported `api` handles incoming traffic).
  if (
    process.env.FUNCTION_TARGET ||
    process.env.K_SERVICE ||
    process.env.FIREBASE_CONFIG ||
    process.env.FUNCTIONS_EMULATOR ||
    process.env.X_GOOGLE_ENTRY_POINT
  ) {
    return false;
  }
  const entry = process.argv[1];
  if (!entry) return false;
  return entry.endsWith('node-build.mjs');
}

if (isMainModule()) {
  startServer();
}