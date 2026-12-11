import Bull from 'bull';
import { bullCreateClient } from '../bull-redis';
import '../redis';
import { AIRequestJob, AIResponse } from '../types/ai';
import { aiServiceRegistry } from './ai-registry.service';
import { aiRequestService } from './ai-request.service';
import { aiProviderService } from './ai-provider.service';
import { runWithTenant } from '../tenant/als-context';

/**
 * AI Queue Service - Manages AI request processing queue using Bull
 */
export class AIQueueService {
  private queue: Bull.Queue<AIRequestJob> | null = null;
  private isInitialized = false;

  constructor() {
    // Pure constructor - zero background handles or Redis connections at import time (Invariant #3)
  }

  /**
   * Get or create Bull queue instance lazily
   */
  getQueue(): Bull.Queue<AIRequestJob> {
    if (!this.queue) {
      // Build into a local first. `this.queue` is declared `Queue | null` and
      // TypeScript does not carry a narrowing of a mutable class field across a
      // method boundary, so `setupProcessors`/`setupEventHandlers` would still
      // see `Queue | null` and fail on every `this.queue.…` access. Passing the
      // freshly constructed instance explicitly keeps the field nullable while
      // handing the helpers a definitely-non-null queue.
      // HA Redis (scale-resilience §5.3): Bull needs maxRetriesPerRequest:null
      // and Sentinel support for blocking commands — the shared cache client
      // is NOT Bull-safe, so queues use the dedicated factory. db0 is the
      // queue keyspace (noeviction; see deploy/nomad/README.md).
      const queue = new Bull<AIRequestJob>('ai-requests', {
        createClient: bullCreateClient(0),
        defaultJobOptions: {
          removeOnComplete: 100, // Keep last 100 completed jobs
          removeOnFail: 200, // Keep last 200 failed jobs (post-failover reconciliation, req. 35)
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000
          }
        }
      });

      this.setupProcessors(queue);
      this.setupEventHandlers(queue);
      this.queue = queue;
    }
    return this.queue;
  }

  /**
   * Initialize the queue service
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      // Test Redis connection
      const q = this.getQueue();
      await q.isReady();

      console.log('✅ AI Queue Service initialized successfully');
      this.isInitialized = true;
    } catch (error) {
      console.warn('⚠️ AI Queue Service could not connect to Redis (deferred):', error instanceof Error ? error.message : error);
    }
  }

  /**
   * Add AI request to processing queue
   */
  async addRequest(job: AIRequestJob): Promise<Bull.Job<AIRequestJob>> {
    const priority = this.getPriorityValue(job.priority);

    const bullJob = await this.getQueue().add('process-ai-request', job, {
      priority,
      delay: 0,
      jobId: job.requestId // Use request ID as job ID for tracking
    });

    console.log(`📝 Added AI request ${job.requestId} to queue with priority ${job.priority}`);
    return bullJob;
  }

  /**
   * Get queue statistics
   */
  async getQueueStats(): Promise<{
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  }> {
    const q = this.getQueue();
    const [waiting, active, completed, failed, delayed] = await Promise.all([
      q.getWaiting(),
      q.getActive(),
      q.getCompleted(),
      q.getFailed(),
      q.getDelayed()
    ]);

    return {
      waiting: waiting.length,
      active: active.length,
      completed: completed.length,
      failed: failed.length,
      delayed: delayed.length
    };
  }

  /**
   * Get job status
   */
  async getJobStatus(requestId: string): Promise<{
    status: string;
    progress?: number;
    error?: string;
  } | null> {
    try {
      const job = await this.getQueue().getJob(requestId);
      if (!job) return null;

      const state = await job.getState();

      return {
        status: state,
        progress: job.progress(),
        error: job.failedReason
      };
    } catch (error) {
      console.error(`Error getting job status for ${requestId}:`, error);
      return null;
    }
  }

  /**
   * Cancel a job
   */
  async cancelJob(requestId: string): Promise<boolean> {
    try {
      const job = await this.getQueue().getJob(requestId);
      if (!job) return false;

      await job.remove();

      // Update request status in database
      await aiRequestService.updateRequestStatus(requestId, 'failed', {
        error: 'Request cancelled by user'
      });

      return true;
    } catch (error) {
      console.error(`Error cancelling job ${requestId}:`, error);
      return false;
    }
  }

  /**
   * Setup queue processors
   */
  private setupProcessors(queue: Bull.Queue<AIRequestJob>): void {
    // Main AI request processor — rebound under the enqueuing tenant's ALS
    // context so metering, entitlement checks, and tenant-scoped queries
    // inside the job resolve the same key as the originating request (4.3).
    queue.process('process-ai-request', 5, async (job: Bull.Job<AIRequestJob>) => {
      const { requestId,  serviceId, input, parameters } = job.data;
      const tenantKey = job.data.tenantKey ?? job.data.userId;

      return runWithTenant(
        {
          tenantKey,
          tenantKeySource: job.data.tenantKeySource ?? 'legacy-uid',
          actorId: job.data.userId,
        },
        async () => {

      try {
        // Update job progress
        await job.progress(10);

        // Get service configuration
        const service = aiServiceRegistry.getService(serviceId);
        if (!service) {
          throw new Error(`Service ${serviceId} not found`);
        }

        // Update request status to processing
        await aiRequestService.updateRequestStatus(requestId, 'processing');
        await job.progress(20);

        // Process the request using the appropriate provider
        const startTime = Date.now();
        const response = await aiProviderService.processRequest(service, {
          requestId,
          input,
          parameters: parameters || {}
        });

        await job.progress(80);

        // Calculate processing time
        const processingTime = Date.now() - startTime;

        // Create AI response
        const aiResponse: Omit<AIResponse, 'id' | 'createdAt'> = {
          requestId,
          result: response.result,
          metadata: {
            processingTime,
            tokensUsed: response.tokensUsed,
            citations: response.citations,
            confidence: response.confidence,
            provider: service.provider,
            model: response.model
          },
          status: 'completed'
        };

        // Save response and update request
        await aiRequestService.completeRequest(requestId, aiResponse);
        await job.progress(100);

        console.log(`✅ Completed AI request ${requestId} in ${processingTime}ms`);
        return aiResponse;

      } catch (error) {
        console.error(`❌ Failed to process AI request ${requestId}:`, error);

        // Update request status to failed
        await aiRequestService.updateRequestStatus(requestId, 'failed', {
          error: error instanceof Error ? error.message : 'Unknown error'
        });

        throw error;
      }
        },
      );
    });
  }

  /**
   * Setup event handlers
   */
  private setupEventHandlers(queue: Bull.Queue<AIRequestJob>): void {
    // Bull can emit these events without a job attached (for example when a
    // global event fires or the job record has already been removed), so every
    // handler must tolerate a null job rather than dereferencing it directly.
    queue.on('completed', (job: Bull.Job<AIRequestJob> | null, _result: any) => {
      console.log(`🎉 Job ${job?.id ?? 'unknown'} completed successfully`);
    });

    queue.on('failed', (job: Bull.Job<AIRequestJob> | null, error: Error) => {
      console.error(`💥 Job ${job?.id ?? 'unknown'} failed:`, error.message);
    });

    queue.on('stalled', (job: Bull.Job<AIRequestJob> | null) => {
      console.warn(`⏰ Job ${job?.id ?? 'unknown'} stalled and will be retried`);
    });

    queue.on('progress', (job: Bull.Job<AIRequestJob> | null, progress: number) => {
      console.log(`📊 Job ${job?.id ?? 'unknown'} progress: ${progress}%`);
    });

    // Handle graceful shutdown
    process.on('SIGTERM', async () => {
      if (this.queue) {
        console.log('🛑 Gracefully shutting down AI queue...');
        await this.queue.close();
      }
    });

    process.on('SIGINT', async () => {
      if (this.queue) {
        console.log('🛑 Gracefully shutting down AI queue...');
        await this.queue.close();
      }
    });
  }

  /**
   * Convert priority string to numeric value for Bull queue
   */
  private getPriorityValue(priority: 'low' | 'normal' | 'high'): number {
    switch (priority) {
      case 'high': return 1;
      case 'normal': return 5;
      case 'low': return 10;
      default: return 5;
    }
  }

  /**
   * Clean up old jobs
   */
  async cleanupJobs(): Promise<void> {
    try {
      const q = this.getQueue();
      // Clean completed jobs older than 24 hours
      await q.clean(24 * 60 * 60 * 1000, 'completed');
      
      // Clean failed jobs older than 7 days
      await q.clean(7 * 24 * 60 * 60 * 1000, 'failed');
      
      console.log('🧹 Cleaned up old queue jobs');
    } catch (error) {
      console.error('Error cleaning up jobs:', error);
    }
  }
}

// Singleton instance
export const aiQueueService = new AIQueueService();