import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../lib/middleware/auth.middleware';
import { repositoryService } from '../lib/services/repository.service';
import { pipelineService } from '../lib/services/pipeline.service';
import { deploymentTrackingService } from '../lib/services/deployment-tracking.service';
import { GitProviderFactory } from '../lib/services/git-providers/index';
import { gitProviderSchema, oauthCallbackSchema, repositoryQuerySchema, webhookPayloadSchema, pipelineCreateSchema, pipelineUpdateSchema, pipelineQuerySchema, deploymentQuerySchema } from '../lib/validations/devops';
import { param } from '../lib/utils/route-params';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware';

import { sendOk, sendError } from '../lib/api-response';

const router = Router();

// Initialize git providers
GitProviderFactory.initialize();

/**
 * POST /api/devops/webhooks/:provider
 * Handle incoming webhooks from git providers.
 *
 * Registered BEFORE the router-wide auth guard: git-provider webhooks are
 * authenticated by HMAC signature (`x-hub-signature-256` / `x-gitlab-token`),
 * not a user JWT, and must remain reachable without `resolveTenantKey`.
 */
// ENVELOPE-EXEMPT: webhook-receiver — git-provider HMAC webhook contract registered pre-auth.
router.post('/webhooks/:provider', async (req, res) => {
  try {
    const provider = gitProviderSchema.parse(param(req, 'provider'));
    const signature = req.headers['x-hub-signature-256'] ||
                     req.headers['x-gitlab-token'] ||
                     req.headers['x-event-key'] || '';

    const payload = webhookPayloadSchema.parse(req.body);
    const rawPayload = JSON.stringify(req.body);

    await repositoryService.handleWebhook(provider, payload as any, signature as string, rawPayload);

    res.json({
      success: true,
      data: {
        message: 'Webhook processed successfully',
      },
    });
  } catch (error) {
    console.error('Error processing webhook:', error instanceof Error ? error.message : String(error));
    return res.status(400).json({
      success: false,
      error: {
        type: 'WEBHOOK_ERROR',
        message: 'Failed to process webhook',
      },
    });
  }
});

// All remaining devops routes require auth; resolve the tenant once at router
// level so handlers can rely on req.tenantKey without per-route middleware edits.
router.use(authMiddleware, resolveTenantKey);

/**
 * GET /api/devops/providers
 * Get available git providers
 */
router.get('/providers', authMiddleware, async (req, res) => {
  try {
    const providers = GitProviderFactory.getAvailableProviders();
    
    sendOk(req, res, {
        providers: providers.map(name => ({
          name,
          displayName: name.charAt(0).toUpperCase() + name.slice(1),
          available: true,
        })),
      });
  } catch (error) {
    console.error('Error getting providers:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get available providers', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/auth/:provider
 * Get OAuth authorization URL for git provider
 */
router.get('/auth/:provider', authMiddleware, async (req, res) => {
  try {
    const provider = gitProviderSchema.parse(param(req, 'provider'));
    const userId = req.user!.id;
    
    const authUrl = await repositoryService.getAuthUrl(provider, userId);
    
    sendOk(req, res, { authUrl });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.issues[0]?.message || 'Invalid provider', details: { type: 'VALIDATION_ERROR' } });
    }

    if (error instanceof Error && error.message.includes('not available')) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    }

    console.error('Error getting auth URL:', error instanceof Error ? error.message : String(error));
    return sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get authorization URL', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/auth/:provider/callback
 * Handle OAuth callback from git provider
 */
router.get('/auth/:provider/callback', async (req, res) => {
  try {
    const provider = gitProviderSchema.parse(param(req, 'provider'));
    const { code, state } = oauthCallbackSchema.parse(req.query);
    
    const result = await repositoryService.handleOAuthCallback(provider, code, state);
    
    // Redirect to frontend with success
    const redirectUrl = new URL('/dashboard/devops', process.env.FRONTEND_URL || 'http://localhost:8080');
    redirectUrl.searchParams.set('connected', provider);
    redirectUrl.searchParams.set('repositories', result.repositories.length.toString());
    
    res.redirect(redirectUrl.toString());
  } catch (error) {
    console.error('Error handling OAuth callback:', error);
    
    // Redirect to frontend with error
    const redirectUrl = new URL('/dashboard/devops', process.env.FRONTEND_URL || 'http://localhost:8080');
    redirectUrl.searchParams.set('error', 'connection_failed');
    redirectUrl.searchParams.set('provider', param(req, 'provider'));
    
    res.redirect(redirectUrl.toString());
  }
});

/**
 * GET /api/devops/repositories
 * Get user repositories
 */
router.get('/repositories', authMiddleware, async (req, res) => {
  try {
    const query = repositoryQuerySchema.parse(req.query);
    const userId = req.user!.id;
    
    let repositories = await repositoryService.getUserRepositories(userId);
    
    // Filter by provider if specified
    if (query.provider) {
      repositories = repositories.filter(repo => repo.provider === query.provider);
    }
    
    // Filter by search term if specified
    if (query.search) {
      const searchTerm = query.search.toLowerCase();
      repositories = repositories.filter(repo =>
        repo.repoUrl.toLowerCase().includes(searchTerm)
      );
    }
    
    // Apply pagination
    const total = repositories.length;
    const paginatedRepos = repositories.slice(query.offset, query.offset + query.limit);
    
    sendOk(req, res, {
        repositories: paginatedRepos,
        pagination: {
          total,
          limit: query.limit,
          offset: query.offset,
          hasMore: query.offset + query.limit < total,
        },
      });
  } catch (error) {
    console.error('Error getting repositories:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get repositories', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/repositories/:id
 * Get repository details
 */
router.get('/repositories/:id', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'id');
    
    // Verify repository belongs to user
    const repositories = await repositoryService.getUserRepositories(req.user!.id);
    const repository = repositories.find(repo => repo.id === repositoryId);
    
    if (!repository) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: 'Repository not found', details: { type: 'NOT_FOUND' } });
    }
    
    const details = await repositoryService.getRepositoryDetails(repositoryId);
    
    sendOk(req, res, {
        repository: {
          ...repository,
          details,
        },
      });
  } catch (error) {
    console.error('Error getting repository details:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get repository details', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * POST /api/devops/repositories/:id/webhook
 * Create webhook for repository
 */
router.post('/repositories/:id/webhook', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'id');
    
    // Verify repository belongs to user
    const repositories = await repositoryService.getUserRepositories(req.user!.id);
    const repository = repositories.find(repo => repo.id === repositoryId);
    
    if (!repository) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: 'Repository not found', details: { type: 'NOT_FOUND' } });
    }
    
    await repositoryService.createWebhook(repositoryId);
    
    sendOk(req, res, {
        message: 'Webhook created successfully',
      });
  } catch (error) {
    console.error('Error creating webhook:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create webhook', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * DELETE /api/devops/repositories/:id/webhook
 * Delete webhook for repository
 */
router.delete('/repositories/:id/webhook', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'id');
    
    // Verify repository belongs to user
    const repositories = await repositoryService.getUserRepositories(req.user!.id);
    const repository = repositories.find(repo => repo.id === repositoryId);
    
    if (!repository) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: 'Repository not found', details: { type: 'NOT_FOUND' } });
    }
    
    await repositoryService.deleteWebhook(repositoryId);
    
    sendOk(req, res, {
        message: 'Webhook deleted successfully',
      });
  } catch (error) {
    console.error('Error deleting webhook:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to delete webhook', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * DELETE /api/devops/repositories/:id
 * Remove repository access
 */
router.delete('/repositories/:id', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'id');
    
    // Verify repository belongs to user
    const repositories = await repositoryService.getUserRepositories(req.user!.id);
    const repository = repositories.find(repo => repo.id === repositoryId);
    
    if (!repository) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: 'Repository not found', details: { type: 'NOT_FOUND' } });
    }
    
    await repositoryService.removeRepository(repositoryId);
    
    sendOk(req, res, {
        message: 'Repository access removed successfully',
      });
  } catch (error) {
    console.error('Error removing repository:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to remove repository access', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/pipelines/templates
 * Get available pipeline templates
 */
router.get('/pipelines/templates', authMiddleware, async (req, res) => {
  try {
    const templates = pipelineService.getPipelineTemplates();
    
    sendOk(req, res, { templates });
  } catch (error) {
    console.error('Error getting pipeline templates:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get pipeline templates', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * POST /api/devops/pipelines
 * Create a new pipeline
 */
router.post('/pipelines', authMiddleware, async (req, res) => {
  try {
    const pipelineData = pipelineCreateSchema.parse(req.body);
    const userId = req.user!.id;
    
    const pipeline = await pipelineService.createPipeline(
      pipelineData.repositoryId,
      userId,
      {
        name: pipelineData.name,
        stages: pipelineData.stages as any,
        triggers: pipelineData.triggers as any,
        environment: pipelineData.environment,
      }
    );
    
    sendOk(req, res, { pipeline }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.issues[0]?.message || 'Validation error', details: { type: 'VALIDATION_ERROR' } });
    }

    if (error instanceof Error && (error.message.includes('not found') || error.message.includes('access denied'))) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && error.message.includes('validation')) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    } else {
      console.error('Error creating pipeline:', error instanceof Error ? error.message : String(error));
      return sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create pipeline', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/repositories/:repositoryId/pipelines
 * Get pipelines for a repository
 */
router.get('/repositories/:repositoryId/pipelines', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'repositoryId');
    const query = pipelineQuerySchema.parse(req.query);
    const userId = req.user!.id;
    
    let pipelines = await pipelineService.getRepositoryPipelines(repositoryId, userId);
    
    // Filter by status if specified
    if (query.status) {
      pipelines = pipelines.filter(pipeline => pipeline.status === query.status);
    }
    
    // Apply pagination
    const total = pipelines.length;
    const paginatedPipelines = pipelines.slice(query.offset, query.offset + query.limit);
    
    sendOk(req, res, {
        pipelines: paginatedPipelines,
        pagination: {
          total,
          limit: query.limit,
          offset: query.offset,
          hasMore: query.offset + query.limit < total,
        },
      });
  } catch (error) {
    console.error('Error getting repository pipelines:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get repository pipelines', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/pipelines/:id
 * Get pipeline by ID
 */
router.get('/pipelines/:id', authMiddleware, async (req, res) => {
  try {
    const pipelineId = param(req, 'id');
    const userId = req.user!.id;
    
    const pipeline = await pipelineService.getPipeline(pipelineId, userId);
    
    sendOk(req, res, { pipeline });
  } catch (error) {
    console.error('Error getting pipeline:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get pipeline', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * PUT /api/devops/pipelines/:id
 * Update pipeline
 */
router.put('/pipelines/:id', authMiddleware, async (req, res) => {
  try {
    const pipelineId = param(req, 'id');
    const updates = pipelineUpdateSchema.parse(req.body);
    const userId = req.user!.id;
    
    const pipeline = await pipelineService.updatePipeline(pipelineId, userId, updates as any);
    
    sendOk(req, res, { pipeline });
  } catch (error) {
    console.error('Error updating pipeline:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && error.message.includes('validation')) {
      sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to update pipeline', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * DELETE /api/devops/pipelines/:id
 * Delete pipeline
 */
router.delete('/pipelines/:id', authMiddleware, async (req, res) => {
  try {
    const pipelineId = param(req, 'id');
    const userId = req.user!.id;
    
    await pipelineService.deletePipeline(pipelineId, userId);
    
    sendOk(req, res, {
        message: 'Pipeline deleted successfully',
      });
  } catch (error) {
    console.error('Error deleting pipeline:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to delete pipeline', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * POST /api/devops/pipelines/:id/execute
 * Execute pipeline manually
 */
router.post('/pipelines/:id/execute', authMiddleware, async (req, res) => {
  try {
    const pipelineId = param(req, 'id');
    const { commit } = req.body || {};
    const userId = req.user!.id;
    
    const deployment = await pipelineService.executePipeline(pipelineId, userId, commit);
    
    sendOk(req, res, { deployment }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      return sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && (error.message.includes('not active') || error.message.includes('inactive'))) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    } else {
      console.error('Error executing pipeline:', error instanceof Error ? error.message : String(error));
      return sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to execute pipeline', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/deployments
 * Get all deployments for the user across all repositories
 */
router.get('/deployments', authMiddleware, async (req, res) => {
  try {
    const userId = req.user!.id;
    const { status, limit, offset } = req.query;
    
    const result = await deploymentTrackingService.getAllUserDeployments(userId, {
      status: status as string,
      limit: limit ? parseInt(limit as string) : undefined,
      offset: offset ? parseInt(offset as string) : undefined,
    });
    
    sendOk(req, res, result);
  } catch (error) {
    console.error('Error getting user deployments:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployments', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/deployments/:id
 * Get deployment details
 */
router.get('/deployments/:id', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    
    const deployment = await deploymentTrackingService.getDeployment(deploymentId, userId);
    
    sendOk(req, res, { deployment });
  } catch (error) {
    console.error('Error getting deployment:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && error.message.includes('Access denied')) {
      sendError(req, res, 403, { code: 'AUTHORIZATION_ERROR', message: error.message, details: { type: 'AUTHORIZATION_ERROR' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/repositories/:repositoryId/deployments
 * Get deployments for a repository
 */
router.get('/repositories/:repositoryId/deployments', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'repositoryId');
    const userId = req.user!.id;
    const query = deploymentQuerySchema.parse(req.query);
    
    const result = await deploymentTrackingService.getRepositoryDeployments(
      repositoryId,
      userId,
      {
        status: query.status,
        limit: query.limit,
        offset: query.offset,
        startDate: query.startDate ? new Date(query.startDate) : undefined,
        endDate: query.endDate ? new Date(query.endDate) : undefined,
      }
    );
    
    sendOk(req, res, result);
  } catch (error) {
    console.error('Error getting repository deployments:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get repository deployments', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/deployments/:id/logs
 * Get deployment logs
 */
router.get('/deployments/:id/logs', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    const { level, stage, limit, offset } = req.query;
    
    const result = await deploymentTrackingService.getDeploymentLogs(
      deploymentId,
      userId,
      {
        level: level as any,
        stage: stage as string,
        limit: limit ? parseInt(limit as string) : undefined,
        offset: offset ? parseInt(offset as string) : undefined,
      }
    );
    
    sendOk(req, res, result);
  } catch (error) {
    console.error('Error getting deployment logs:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment logs', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * POST /api/devops/deployments/:id/cancel
 * Cancel a running deployment
 */
router.post('/deployments/:id/cancel', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    const { reason } = req.body;
    
    await deploymentTrackingService.cancelDeployment(deploymentId, userId, reason);
    
    sendOk(req, res, {
        message: 'Deployment canceled successfully',
      });
  } catch (error) {
    console.error('Error canceling deployment:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && error.message.includes('Can only cancel')) {
      sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to cancel deployment', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * POST /api/devops/deployments/:id/rollback
 * Rollback a deployment
 */
router.post('/deployments/:id/rollback', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    const { targetCommit, targetDeploymentId, reason, skipValidation } = req.body;
    
    const rollbackDeployment = await deploymentTrackingService.rollbackDeployment(
      deploymentId,
      userId,
      { targetCommit, targetDeploymentId, reason, skipValidation }
    );
    
    sendOk(req, res, {
        deployment: rollbackDeployment,
        message: 'Rollback deployment created successfully',
      }, { status: 201 });
  } catch (error) {
    console.error('Error rolling back deployment:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else if (error instanceof Error && error.message.includes('Can only rollback')) {
      sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: error.message, details: { type: 'VALIDATION_ERROR' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to rollback deployment', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/deployments/:id/recovery
 * Get deployment recovery options
 */
router.get('/deployments/:id/recovery', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    
    const recoveryOptions = await deploymentTrackingService.getRecoveryOptions(deploymentId, userId);
    
    sendOk(req, res, recoveryOptions);
  } catch (error) {
    console.error('Error getting recovery options:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get recovery options', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/repositories/:repositoryId/analytics
 * Get deployment analytics for a repository
 */
router.get('/repositories/:repositoryId/analytics', authMiddleware, async (req, res) => {
  try {
    const repositoryId = param(req, 'repositoryId');
    const userId = req.user!.id;
    const { period } = req.query;
    
    const analytics = await deploymentTrackingService.getDeploymentAnalytics(
      repositoryId,
      userId,
      period as 'day' | 'week' | 'month' | 'year'
    );
    
    sendOk(req, res, { analytics });
  } catch (error) {
    console.error('Error getting deployment analytics:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment analytics', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/deployments/:id/status
 * Get real-time deployment status
 */
router.get('/deployments/:id/status', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    
    // Verify user has access to this deployment
    await deploymentTrackingService.getDeployment(deploymentId, userId);
    
    const cachedStatus = deploymentTrackingService.getDeploymentStatusFromCache(deploymentId);
    
    sendOk(req, res, {
        deploymentId,
        status: cachedStatus?.status || 'unknown',
        lastUpdated: cachedStatus?.updatedAt || null,
        logs: cachedStatus?.logs || [],
      });
  } catch (error) {
    console.error('Error getting deployment status:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment status', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * POST /api/devops/deployments/:id/retry
 * Retry a failed deployment
 */
router.post('/deployments/:id/retry', authMiddleware, async (req, res) => {
  try {
    const deploymentId = param(req, 'id');
    const userId = req.user!.id;
    
    const deployment = await deploymentTrackingService.getDeployment(deploymentId, userId);
    
    if (deployment.status !== 'failed') {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: 'Can only retry failed deployments', details: { type: 'VALIDATION_ERROR' } });
    }
    
    if (!deployment.pipelineId) {
      return sendError(req, res, 400, { code: 'VALIDATION_ERROR', message: 'Cannot retry deployment without associated pipeline', details: { type: 'VALIDATION_ERROR' } });
    }
    
    // Execute the pipeline again with the same commit
    const newDeployment = await pipelineService.executePipeline(
      deployment.pipelineId,
      userId,
      deployment.commit
    );
    
    sendOk(req, res, {
        deployment: newDeployment,
        message: 'Deployment retry initiated successfully',
      }, { status: 201 });
  } catch (error) {
    console.error('Error retrying deployment:', error);
    
    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, { code: 'NOT_FOUND', message: error.message, details: { type: 'NOT_FOUND' } });
    } else {
      sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to retry deployment', details: { type: 'INTERNAL_SERVER_ERROR' } });
    }
  }
});

/**
 * GET /api/devops/analytics/overview
 * Get overall deployment analytics across all repositories
 */
router.get('/analytics/overview', authMiddleware, async (req, res) => {
  try {
    const userId = req.user!.id;
    const { period = 'month' } = req.query;
    
    const repositories = await repositoryService.getUserRepositories(userId);
    
    // Get analytics for all repositories
    const analyticsPromises = repositories.map(repo =>
      deploymentTrackingService.getDeploymentAnalytics(
        repo.id,
        userId,
        period as 'day' | 'week' | 'month' | 'year'
      )
    );
    
    const allAnalytics = await Promise.all(analyticsPromises);
    
    // Aggregate metrics across all repositories
    const aggregatedMetrics = allAnalytics.reduce(
      (acc, analytics) => {
        acc.totalDeployments += analytics.metrics.totalDeployments;
        acc.successfulDeployments += analytics.metrics.successfulDeployments;
        acc.failedDeployments += analytics.metrics.failedDeployments;
        acc.totalDeploymentTime += analytics.metrics.averageDeploymentTime * analytics.metrics.totalDeployments;
        
        // Merge deployment status counts
        Object.entries(analytics.metrics.deploymentsByStatus).forEach(([status, count]) => {
          acc.deploymentsByStatus[status] = (acc.deploymentsByStatus[status] || 0) + count;
        });
        
        return acc;
      },
      {
        totalDeployments: 0,
        successfulDeployments: 0,
        failedDeployments: 0,
        totalDeploymentTime: 0,
        deploymentsByStatus: {} as Record<string, number>,
      }
    );
    
    const averageDeploymentTime = aggregatedMetrics.totalDeployments > 0
      ? aggregatedMetrics.totalDeploymentTime / aggregatedMetrics.totalDeployments
      : 0;
    
    const successRate = aggregatedMetrics.totalDeployments > 0
      ? (aggregatedMetrics.successfulDeployments / aggregatedMetrics.totalDeployments) * 100
      : 0;
    
    sendOk(req, res, {
        overview: {
          totalRepositories: repositories.length,
          totalDeployments: aggregatedMetrics.totalDeployments,
          successfulDeployments: aggregatedMetrics.successfulDeployments,
          failedDeployments: aggregatedMetrics.failedDeployments,
          averageDeploymentTime,
          successRate,
          deploymentsByStatus: aggregatedMetrics.deploymentsByStatus,
        },
        repositoryAnalytics: allAnalytics,
        period,
      });
  } catch (error) {
    console.error('Error getting deployment overview:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment overview', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/analytics/health
 * Get deployment health metrics for monitoring
 */
router.get('/analytics/health', authMiddleware, async (req, res) => {
  try {
    const userId = req.user!.id;
    
    const healthMetrics = await deploymentTrackingService.getDeploymentHealthMetrics(userId);
    
    sendOk(req, res, { healthMetrics });
  } catch (error) {
    console.error('Error getting deployment health metrics:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment health metrics', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * GET /api/devops/analytics/trends
 * Get deployment performance trends
 */
router.get('/analytics/trends', authMiddleware, async (req, res) => {
  try {
    const userId = req.user!.id;
    const { days = '30' } = req.query;
    
    const trends = await deploymentTrackingService.getDeploymentTrends(
      userId,
      parseInt(days as string)
    );
    
    sendOk(req, res, { trends });
  } catch (error) {
    console.error('Error getting deployment trends:', error);
    sendError(req, res, 500, { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to get deployment trends', details: { type: 'INTERNAL_SERVER_ERROR' } });
  }
});

/**
 * POST /api/devops/webhooks/:provider is registered at the top of this file
 * (before the router-wide auth guard) — see the comment there.
 */

export default router;