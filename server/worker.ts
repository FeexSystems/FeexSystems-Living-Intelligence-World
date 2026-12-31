import dotenv from 'dotenv';
// Load .env BEFORE any module constructs clients from process.env.
dotenv.config();

import { initializeInfrastructure } from './index';
import { disconnectDatabase } from './lib/database';
import { disconnectRedis } from './lib/redis';
import {
  startAutonomousOpsQueue,
  stopAutonomousOpsQueue,
} from './lib/services/autonomous-ops/autonomous-ops-queue';
import {
  startPrimeScheduler,
  stopPrimeScheduler,
} from './lib/services/autonomous-ops/prime-scheduler';

/**
 * Queue-worker runtime entrypoint (worker-runtime container target).
 *
 * Runs the same infrastructure initialization as the API server — which
 * registers the Bull queue processors (AI requests, security scans) — but
 * WITHOUT the HTTP listener. Deploy as a separate replica set so queue
 * processing scales independently of request traffic.
 *
 * Non-Blocking Invariant: infrastructure init failures degrade gracefully;
 * the worker stays alive and retries on the next job pull.
 */
async function main() {
  try {
    await initializeInfrastructure();
    console.log('Worker runtime ready — Bull queue processors active');
  } catch (err) {
    console.error('Worker infrastructure init failed (continuing, jobs will retry):', err);
  }

  if (process.env.AUTONOMOUS_OPS_ENABLED === 'true') {
    const queueStarted = startAutonomousOpsQueue();
    const schedulerStarted = startPrimeScheduler();
    console.log(
      `FEEX-COMMAND autonomous ops active (queue=${queueStarted}, scheduler=${schedulerStarted})`,
    );
  } else {
    console.log('FEEX-COMMAND autonomous ops disabled (AUTONOMOUS_OPS_ENABLED !== "true")');
  }

  const gracefulShutdown = async (signal: string) => {
    console.log(`Received ${signal}. Worker shutting down...`);
    try {
      stopPrimeScheduler();
      await stopAutonomousOpsQueue();
      await disconnectDatabase();
      await disconnectRedis();
    } catch (error) {
      console.error('Error during worker shutdown:', error);
    }
    process.exit(0);
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection in worker:', reason);
  });

  // Keep the process alive — Bull processors hold Redis connections open,
  // but guard against accidental exit if all queues are disabled.
  setInterval(() => {}, 1 << 30);
}

main().catch((err) => {
  console.error('Fatal worker startup error:', err);
  process.exit(1);
});
