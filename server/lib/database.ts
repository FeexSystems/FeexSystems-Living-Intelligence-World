import { PrismaClient } from '@prisma/client';
import { logger } from './logging';
import { createTenantExtension } from './tenant/prisma-tenant-extension';

declare global {
  var __prisma: PrismaClient | undefined;
}

// Prevent multiple instances of Prisma Client in development
const basePrisma = globalThis.__prisma || new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
});

// Apply tenant extension for multi-tenancy query scoping
const prisma = basePrisma.$extends(createTenantExtension()) as unknown as PrismaClient;

if (process.env.NODE_ENV === 'development') {
  globalThis.__prisma = basePrisma;
}

export { prisma, prisma as db };

// Database connection helper
export async function connectDatabase() {
  try {
    await prisma.$connect();
    logger.info('✅ Database connected successfully');
  } catch (error) {
    logger.warn('⚠️ Database connection non-fatal warning:', error instanceof Error ? error.message : error);
  }
}

// Database disconnection helper
export async function disconnectDatabase() {
  try {
    await prisma.$disconnect();
    logger.info('✅ Database disconnected successfully');
  } catch (error) {
    logger.error('❌ Database disconnection failed:', error);
  }
}

// Health check
export async function checkDatabaseHealth() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'healthy', timestamp: new Date().toISOString() };
  } catch (error) {
    return {
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString()
    };
  }
}

/**
 * Patroni/PG HA role + lag probe (scale-resilience §7, req. 51).
 * Returns null when the query fails or the server is not Postgres HA
 * (e.g. SQLite dev). Never throws — health endpoint must stay cheap.
 */
export async function getPostgresReplicationInfo(): Promise<{
  role: 'primary' | 'replica' | 'unknown';
  replicaLagSeconds: number | null;
} | null> {
  try {
    const rows = await prisma.$queryRaw<
      Array<{ is_replica: boolean; lag_seconds: number | null }>
    >`
      SELECT
        pg_is_in_recovery() AS is_replica,
        CASE
          WHEN pg_is_in_recovery()
          THEN EXTRACT(EPOCH FROM (now() - pg_last_xact_replay_timestamp()))::int
          ELSE NULL
        END AS lag_seconds
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      role: row.is_replica ? 'replica' : 'primary',
      replicaLagSeconds:
        row.lag_seconds === null ? null : Math.max(0, Math.round(row.lag_seconds)),
    };
  } catch {
    return null;
  }
}