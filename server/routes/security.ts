import express from 'express';
import 'zod';
import { authMiddleware } from '../lib/middleware/auth.middleware';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware';
import { param } from '../lib/utils/route-params';
import { rateLimit } from 'express-rate-limit';
import { securityService } from '../lib/services/security.service';
import {
  securityScanRequestSchema,
  scanQuerySchema,
  cveSearchSchema,
  validateScanTarget,
  sanitizeScanConfiguration
} from '../lib/validations/security';
import { securityCronService } from '../lib/services/security-cron.service';
import { vulnerabilityReportingService } from '../lib/services/vulnerability-reporting.service';
import { vulnerabilityAlertingService } from '../lib/services/vulnerability-alerting.service';
import { vulnerabilityRemediationService } from '../lib/services/vulnerability-remediation.service';

import { sendOk, sendError } from '../lib/api-response';

const router = express.Router();

// Apply authentication to all security routes.
//
// No tenantIsolationMiddleware: security scans are scoped to the requesting
// user/organisation, not to a resolved tenant key, and no handler reads
// `req.prisma` or `req.tenantKey`. Mounting the isolation guard here rejected
// every request with TENANT_KEY_REQUIRED.
router.use(authMiddleware);
router.use(resolveTenantKey);

/**
 * POST /api/security/scan
 * Initiate a new security scan
 */
router.post('/scan',
  rateLimit({ windowMs: 60 * 1000, limit: 10 }), // 10 scans per minute
  async (req, res) => {
    try {
      // Validate request body
      const validation = securityScanRequestSchema.safeParse(req.body);
      if (!validation.success) {
        return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid request data', details: { issues: validation.error.issues } });
      }

      const { target, scanType, configuration, scheduledAt, priority } = validation.data;
      const userId = req.user!.id;

      // Additional target validation
      const targetValidation = validateScanTarget(target);
      if (!targetValidation.isValid) {
        return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid scan target', details: { issues: targetValidation.errors } });
      }

      // Sanitize configuration if provided
      const sanitizedConfig = configuration ? sanitizeScanConfiguration(configuration) : undefined;

      // Parse scheduled date if provided
      const scheduledDate = scheduledAt ? new Date(scheduledAt) : undefined;

      // Validate scheduled date is in the future
      if (scheduledDate && scheduledDate <= new Date()) {
        return sendError(req, res, 400, 'Scheduled time must be in the future');
      }

      // Submit the scan
      const result = await securityService.submitScan({
        userId,
        target: target as any,
        scanType,
        configuration: sanitizedConfig,
        scheduledAt: scheduledDate,
        priority
      });

      if (!result.success) {
        return sendError(req, res, 400, result.error ?? 'Request failed');
      }

      sendOk(req, res, {
          scanId: result.scanId,
          status: 'queued',
          message: scheduledDate ? 'Scan scheduled successfully' : 'Scan initiated successfully'
        }, { status: 201 });

    } catch (error) {
      console.error('Error initiating security scan:', error);
      sendError(req, res, 500, 'Failed to initiate security scan');
    }
  }
);

/**
 * GET /api/security/scans
 * Get user's security scan history
 */
router.get('/scans', async (req, res) => {
  try {
    // Validate query parameters
    const queryValidation = scanQuerySchema.safeParse(req.query);
    if (!queryValidation.success) {
      return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid query parameters', details: { issues: queryValidation.error.issues } });
    }

    const { limit = 20, offset = 0, status, scanType } = queryValidation.data;
    const userId = req.user!.id;

    // Get user's scans
    const result = await securityService.getUserScans(userId, {
      limit,
      offset,
      status,
      scanType
    });

    sendOk(req, res, {
        scans: result.scans,
        pagination: {
          total: result.total,
          limit,
          offset,
          hasMore: offset + limit < result.total
        }
      });

  } catch (error) {
    console.error('Error fetching security scans:', error);
    sendError(req, res, 500, 'Failed to fetch security scans');
  }
});

/**
 * GET /api/security/scan/:id/results
 * Get detailed scan results
 */
router.get('/scan/:id/results', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    // Validate scan ID format
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid scan ID');
    }

    const result = await securityService.getScanResults(id, userId);

    if (result.error) {
      const statusCode = result.error === 'Scan not found' ? 404 :
        result.error === 'Unauthorized' ? 403 : 400;
      return sendError(req, res, statusCode, result.error ?? 'Request failed');
    }

    if (!result.scan) {
      return sendError(req, res, 404, 'Scan not found');
    }

    sendOk(req, res, {
        scan: result.scan,
        hasResults: !!result.scan.results,
        completedAt: result.scan.completedAt
      });

  } catch (error) {
    console.error('Error fetching scan results:', error);
    sendError(req, res, 500, 'Failed to fetch scan results');
  }
});

/**
 * GET /api/security/scan/:id/status
 * Get scan status and progress
 */
router.get('/scan/:id/status', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    // Validate scan ID format
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid scan ID');
    }

    const result = await securityService.getScanStatus(id);

    if (result.error) {
      return sendError(req, res, 404, result.error);
    }

    // Check if scan belongs to user
    if (result.scan?.userId !== userId) {
      return sendError(req, res, 403, 'Unauthorized access to scan');
    }

    sendOk(req, res, {
        scan: result.scan,
        queueStatus: result.queueStatus
      });

  } catch (error) {
    console.error('Error fetching scan status:', error);
    sendError(req, res, 500, 'Failed to fetch scan status');
  }
});

/**
 * DELETE /api/security/scan/:id
 * Cancel a security scan
 */
router.delete('/scan/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    // Validate scan ID format
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid scan ID');
    }

    const result = await securityService.cancelScan(id, userId);

    if (!result.success) {
      const statusCode = result.error === 'Scan not found' ? 404 :
        result.error === 'Unauthorized' ? 403 : 400;
      return sendError(req, res, statusCode, result.error ?? 'Request failed');
    }

    sendOk(req, res, { message: 'Scan cancelled successfully' });

  } catch (error) {
    console.error('Error cancelling security scan:', error);
    sendError(req, res, 500, 'Failed to cancel security scan');
  }
});

/**
 * GET /api/security/scanners
 * Get available security scanners
 */
router.get('/scanners', async (req, res) => {
  try {
    const scanners = securityService.getAvailableScanners();

    sendOk(req, res, {
        scanners,
        total: scanners.length
      });
  } catch (error) {
    console.error('Error fetching security scanners:', error);
    sendError(req, res, 500, 'Failed to fetch security scanners');
  }
});

/**
 * GET /api/security/scanners/:scanType
 * Get scanners by scan type
 */
router.get('/scanners/:scanType', async (req, res) => {
  try {
    const scanType = param(req, 'scanType');

    // Validate scan type
    const validScanTypes = ['VULNERABILITY', 'PENETRATION', 'COMPLIANCE'];
    if (!validScanTypes.includes(scanType.toUpperCase())) {
      return sendError(req, res, 400, 'Invalid scan type. Must be one of: ' + validScanTypes.join(', '));
    }

    const scanners = securityService.getScannersByScanType(scanType.toUpperCase() as any);

    sendOk(req, res, {
        scanners,
        scanType,
        total: scanners.length
      });
  } catch (error) {
    console.error('Error fetching scanners by type:', error);
    sendError(req, res, 500, 'Failed to fetch scanners');
  }
});

/**
 * GET /api/security/stats
 * Get user's security scan statistics
 */
router.get('/stats', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || 'day';

    // Validate period
    const validPeriods = ['hour', 'day', 'week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const stats = await securityService.getUserStats(userId, period as any);

    sendOk(req, res, {
        stats,
        period
      });

  } catch (error) {
    console.error('Error fetching security stats:', error);
    sendError(req, res, 500, 'Failed to fetch security statistics');
  }
});

/**
 * GET /api/security/cve/search
 * Search CVE database
 */
router.get('/cve/search', async (req, res) => {
  try {
    // Validate query parameters
    const validation = cveSearchSchema.safeParse(req.query);
    if (!validation.success) {
      return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid search parameters', details: { issues: validation.error.issues } });
    }

    const { keyword, limit = 50 } = validation.data;

    const results = await securityService.searchCVEs(keyword, limit);

    sendOk(req, res, {
        cves: results,
        keyword,
        total: results.length
      });

  } catch (error) {
    console.error('Error searching CVEs:', error);
    sendError(req, res, 500, 'Failed to search CVE database');
  }
});

/**
 * GET /api/security/cve/:id
 * Get specific CVE information
 */
router.get('/cve/:id', async (req, res) => {
  try {
    const id = param(req, 'id');

    // Validate CVE ID format
    const cveIdRegex = /^CVE-\d{4}-\d{4,}$/;
    if (!cveIdRegex.test(id)) {
      return sendError(req, res, 400, 'Invalid CVE ID format. Expected format: CVE-YYYY-NNNN');
    }

    const cve = await securityService.getCVE(id);

    if (!cve) {
      return sendError(req, res, 404, 'CVE not found');
    }

    sendOk(req, res, { cve });

  } catch (error) {
    console.error('Error fetching CVE:', error);
    sendError(req, res, 500, 'Failed to fetch CVE information');
  }
});

/**
 * GET /api/security/cve/recent
 * Get recent CVEs
 */
router.get('/cve/recent', async (req, res) => {
  try {
    const days = parseInt(req.query.days as string) || 30;
    const limit = parseInt(req.query.limit as string) || 100;

    // Validate parameters
    if (days < 1 || days > 365) {
      return sendError(req, res, 400, 'Days must be between 1 and 365');
    }

    if (limit < 1 || limit > 500) {
      return sendError(req, res, 400, 'Limit must be between 1 and 500');
    }

    const cves = await securityService.getRecentCVEs(days, limit);

    sendOk(req, res, {
        cves,
        days,
        total: cves.length
      });

  } catch (error) {
    console.error('Error fetching recent CVEs:', error);
    sendError(req, res, 500, 'Failed to fetch recent CVEs');
  }
});

/**
 * GET /api/security/scanner/:id/test
 * Test scanner availability
 */
router.get('/scanner/:id/test', async (req, res) => {
  try {
    const id = param(req, 'id');

    const result = await securityService.testScanner(id);

    sendOk(req, res, {
        scannerId: id,
        available: result.success,
        error: result.error
      });

  } catch (error) {
    console.error('Error testing scanner:', error);
    sendError(req, res, 500, 'Failed to test scanner');
  }
});

// Admin routes (require admin role)
/**
 * GET /api/security/admin/queue/stats
 * Get queue statistics (admin only)
 */
router.get('/admin/queue/stats', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const stats = await securityService.getQueueStats();

    sendOk(req, res, { stats });

  } catch (error) {
    console.error('Error fetching queue stats:', error);
    sendError(req, res, 500, 'Failed to fetch queue statistics');
  }
});

/**
 * GET /api/security/admin/system/stats
 * Get system statistics (admin only)
 */
router.get('/admin/system/stats', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const stats = await securityService.getSystemStats();

    sendOk(req, res, { stats });

  } catch (error) {
    console.error('Error fetching system stats:', error);
    sendError(req, res, 500, 'Failed to fetch system statistics');
  }
});

/**
 * GET /api/security/admin/health
 * Get service health status (admin only)
 */
router.get('/admin/health', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const health = await securityService.getHealthStatus();

    sendOk(req, res, { health });

  } catch (error) {
    console.error('Error fetching health status:', error);
    sendError(req, res, 500, 'Failed to fetch health status');
  }
});

/**
 * PUT /api/security/admin/scanner/:id
 * Update scanner configuration (admin only)
 */
router.put('/admin/scanner/:id', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const id = param(req, 'id');
    const updates = req.body;

    // Basic validation
    if (!updates || typeof updates !== 'object') {
      return sendError(req, res, 400, 'Invalid update data');
    }

    const result = await securityService.updateScanner(id, updates);

    if (!result.success) {
      return sendError(req, res, 400, result.error ?? 'Request failed');
    }

    sendOk(req, res, { message: 'Scanner updated successfully' });

  } catch (error) {
    console.error('Error updating scanner:', error);
    sendError(req, res, 500, 'Failed to update scanner');
  }
});

// Scheduled scanning endpoints

/**
 * POST /api/security/schedule
 * Create a recurring scan schedule
 */
router.post('/schedule',
  rateLimit({ windowMs: 60 * 1000, limit: 5 }), // 5 schedules per minute
  async (req, res) => {
    try {
      const { target, scanType, cronExpression, configuration, isActive } = req.body;
      const userId = req.user!.id;

      // Validate required fields
      if (!target || !scanType || !cronExpression) {
        return sendError(req, res, 400, 'Target, scan type, and cron expression are required');
      }

      // Validate target
      const targetValidation = validateScanTarget(target);
      if (!targetValidation.isValid) {
        return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid scan target', details: { issues: targetValidation.errors } });
      }

      // Validate scan type
      const validScanTypes = ['VULNERABILITY', 'PENETRATION', 'COMPLIANCE'];
      if (!validScanTypes.includes(scanType.toUpperCase())) {
        return sendError(req, res, 400, 'Invalid scan type. Must be one of: ' + validScanTypes.join(', '));
      }

      // Sanitize configuration if provided
      const sanitizedConfig = configuration ? sanitizeScanConfiguration(configuration) : undefined;

      const result = await securityCronService.createRecurringScan({
        userId,
        target,
        scanType: scanType.toUpperCase(),
        cronExpression,
        configuration: sanitizedConfig,
        isActive
      });

      if (!result.success) {
        return sendError(req, res, 400, result.error ?? 'Request failed');
      }

      sendOk(req, res, {
          scheduleId: result.scheduleId,
          message: 'Recurring scan schedule created successfully'
        }, { status: 201 });

    } catch (error) {
      console.error('Error creating recurring scan schedule:', error);
      sendError(req, res, 500, 'Failed to create recurring scan schedule');
    }
  }
);

/**
 * DELETE /api/security/schedule/:id
 * Stop a recurring scan schedule
 */
router.delete('/schedule/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
req.user!.id;

    // Validate schedule ID format
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid schedule ID');
    }

    // TODO: Add authorization check to ensure user owns the schedule (future enhancement - service currently handles ownership globally)

    const result = await securityCronService.stopRecurringScan(id);

    if (!result.success) {
      return sendError(req, res, 400, result.error ?? 'Request failed');
    }

    sendOk(req, res, { message: 'Recurring scan schedule stopped successfully' });

  } catch (error) {
    console.error('Error stopping recurring scan schedule:', error);
    sendError(req, res, 500, 'Failed to stop recurring scan schedule');
  }
});

/**
 * GET /api/security/admin/cron/status
 * Get cron service status (admin only)
 */
router.get('/admin/cron/status', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const status = securityCronService.getStatus();

    sendOk(req, res, { status });

  } catch (error) {
    console.error('Error fetching cron status:', error);
    sendError(req, res, 500, 'Failed to fetch cron status');
  }
});

// Vulnerability Reporting and Dashboard Endpoints

/**
 * GET /api/security/dashboard
 * Get vulnerability dashboard data
 */
router.get('/dashboard', async (req, res) => {
  try {
    const userId = req.user!.id;
    const timeframe = (req.query.timeframe as string) || '30d';

    // Validate timeframe
    const validTimeframes = ['7d', '30d', '90d'];
    if (!validTimeframes.includes(timeframe)) {
      return sendError(req, res, 400, 'Invalid timeframe. Must be one of: ' + validTimeframes.join(', '));
    }

    const dashboardData = await vulnerabilityReportingService.getDashboardData(userId, timeframe as any);

    sendOk(req, res, dashboardData);

  } catch (error) {
    console.error('Error fetching vulnerability dashboard:', error);
    sendError(req, res, 500, 'Failed to fetch vulnerability dashboard data');
  }
});

/**
 * GET /api/security/vulnerability-trends
 * Get vulnerability trends over time
 */
router.get('/vulnerability-trends', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || '30d';

    // Validate period
    const validPeriods = ['7d', '30d', '90d'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const trends = await vulnerabilityReportingService.getVulnerabilityTrends(userId, period as any);

    sendOk(req, res, trends);

  } catch (error) {
    console.error('Error fetching vulnerability trends:', error);
    sendError(req, res, 500, 'Failed to fetch vulnerability trends');
  }
});

/**
 * GET /api/security/vulnerability-report
 * Get detailed vulnerability report with filters
 */
router.get('/vulnerability-report', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { severity, scanType, startDate, endDate, components } = req.query;

    const filters: any = {};

    // Parse severity filter
    if (severity) {
      filters.severity = Array.isArray(severity) ? severity : [severity];
    }

    // Parse scan type filter
    if (scanType) {
      filters.scanType = Array.isArray(scanType) ? scanType : [scanType];
    }

    // Parse date range
    if (startDate && endDate) {
      filters.dateRange = {
        start: new Date(startDate as string),
        end: new Date(endDate as string)
      };
    }

    // Parse components filter
    if (components) {
      filters.components = Array.isArray(components) ? components : [components];
    }

    const report = await vulnerabilityReportingService.getVulnerabilityReport(userId, filters);

    sendOk(req, res, report);

  } catch (error) {
    console.error('Error generating vulnerability report:', error);
    sendError(req, res, 500, 'Failed to generate vulnerability report');
  }
});

/**
 * POST /api/security/compliance-report
 * Generate compliance report for a specific framework
 */
router.post('/compliance-report', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { framework, startDate, endDate } = req.body;

    // Validate required fields
    if (!framework || !startDate || !endDate) {
      return sendError(req, res, 400, 'Framework, start date, and end date are required');
    }

    // Validate framework
    const validFrameworks = ['SOC2', 'ISO27001', 'PCI_DSS', 'HIPAA', 'GDPR'];
    if (!validFrameworks.includes(framework)) {
      return sendError(req, res, 400, 'Invalid framework. Must be one of: ' + validFrameworks.join(', '));
    }

    // Validate dates
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return sendError(req, res, 400, 'Invalid date format');
    }

    if (start >= end) {
      return sendError(req, res, 400, 'Start date must be before end date');
    }

    const report = await vulnerabilityReportingService.generateComplianceReport(
      userId,
      framework,
      { startDate: start, endDate: end }
    );

    sendOk(req, res, report);

  } catch (error) {
    console.error('Error generating compliance report:', error);
    sendError(req, res, 500, 'Failed to generate compliance report');
  }
});

// Vulnerability Alerting Endpoints

/**
 * GET /api/security/alerts
 * Get user's vulnerability alerts
 */
router.get('/alerts', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { status, severity, limit = 50, offset = 0 } = req.query;

    const filters: any = {
      limit: parseInt(limit as string),
      offset: parseInt(offset as string)
    };

    if (status) {
      filters.status = status;
    }

    if (severity) {
      filters.severity = Array.isArray(severity) ? severity : [severity];
    }

    const result = await vulnerabilityAlertingService.getUserAlerts(userId, filters);

    sendOk(req, res, {
        alerts: result.alerts,
        pagination: {
          total: result.total,
          limit: filters.limit,
          offset: filters.offset,
          hasMore: filters.offset + filters.limit < result.total
        }
      });

  } catch (error) {
    console.error('Error fetching alerts:', error);
    sendError(req, res, 500, 'Failed to fetch alerts');
  }
});

/**
 * POST /api/security/alert-rules
 * Create a new alert rule
 */
router.post('/alert-rules', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { name, description, conditions, actions, isActive = true } = req.body;

    // Validate required fields
    if (!name || !conditions || !actions) {
      return sendError(req, res, 400, 'Name, conditions, and actions are required');
    }

    // Validate conditions array
    if (!Array.isArray(conditions) || conditions.length === 0) {
      return sendError(req, res, 400, 'At least one condition is required');
    }

    // Validate actions array
    if (!Array.isArray(actions) || actions.length === 0) {
      return sendError(req, res, 400, 'At least one action is required');
    }

    const rule = await vulnerabilityAlertingService.createAlertRule(userId, {
      name,
      description,
      conditions,
      actions,
      isActive
    });

    sendOk(req, res, rule, { status: 201 });

  } catch (error) {
    console.error('Error creating alert rule:', error);
    sendError(req, res, 500, 'Failed to create alert rule');
  }
});

/**
 * GET /api/security/alert-rules
 * Get user's alert rules
 */
router.get('/alert-rules', async (req, res) => {
  try {
    const userId = req.user!.id;
    const rules = await vulnerabilityAlertingService.getAlertRules(userId);

    sendOk(req, res, {
        rules,
        total: rules.length
      });

  } catch (error) {
    console.error('Error fetching alert rules:', error);
    sendError(req, res, 500, 'Failed to fetch alert rules');
  }
});

/**
 * PUT /api/security/alert-rules/:id
 * Update an alert rule
 */
router.put('/alert-rules/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
    const updates = req.body;

    // Validate rule ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid rule ID');
    }

    const updatedRule = await vulnerabilityAlertingService.updateAlertRule(id, updates);

    if (!updatedRule) {
      return sendError(req, res, 404, 'Alert rule not found');
    }

    sendOk(req, res, updatedRule);

  } catch (error) {
    console.error('Error updating alert rule:', error);
    sendError(req, res, 500, 'Failed to update alert rule');
  }
});

/**
 * DELETE /api/security/alert-rules/:id
 * Delete an alert rule
 */
router.delete('/alert-rules/:id', async (req, res) => {
  try {
    const id = param(req, 'id');

    // Validate rule ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid rule ID');
    }

    const deleted = await vulnerabilityAlertingService.deleteAlertRule(id);

    if (!deleted) {
      return sendError(req, res, 404, 'Alert rule not found');
    }

    sendOk(req, res, { message: 'Alert rule deleted successfully' });

  } catch (error) {
    console.error('Error deleting alert rule:', error);
    sendError(req, res, 500, 'Failed to delete alert rule');
  }
});

/**
 * PUT /api/security/alerts/:id/acknowledge
 * Acknowledge an alert
 */
router.put('/alerts/:id/acknowledge', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    // Validate alert ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid alert ID');
    }

    const acknowledged = await vulnerabilityAlertingService.acknowledgeAlert(id, userId);

    if (!acknowledged) {
      return sendError(req, res, 404, 'Alert not found or already acknowledged');
    }

    sendOk(req, res, { message: 'Alert acknowledged successfully' });

  } catch (error) {
    console.error('Error acknowledging alert:', error);
    sendError(req, res, 500, 'Failed to acknowledge alert');
  }
});

/**
 * PUT /api/security/alerts/:id/resolve
 * Resolve an alert
 */
router.put('/alerts/:id/resolve', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    // Validate alert ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid alert ID');
    }

    const resolved = await vulnerabilityAlertingService.resolveAlert(id, userId);

    if (!resolved) {
      return sendError(req, res, 404, 'Alert not found or already resolved');
    }

    sendOk(req, res, { message: 'Alert resolved successfully' });

  } catch (error) {
    console.error('Error resolving alert:', error);
    sendError(req, res, 500, 'Failed to resolve alert');
  }
});

/**
 * GET /api/security/notification-templates
 * Get available notification templates
 */
router.get('/notification-templates', async (req, res) => {
  try {
    const templates = vulnerabilityAlertingService.getNotificationTemplates();

    sendOk(req, res, {
        templates,
        total: templates.length
      });

  } catch (error) {
    console.error('Error fetching notification templates:', error);
    sendError(req, res, 500, 'Failed to fetch notification templates');
  }
});

/**
 * POST /api/security/notification-templates
 * Create a custom notification template
 */
router.post('/notification-templates', async (req, res) => {
  try {
    const { name, type, subject, body, variables } = req.body;

    // Validate required fields
    if (!name || !type || !body) {
      return sendError(req, res, 400, 'Name, type, and body are required');
    }

    // Validate type
    const validTypes = ['email', 'slack', 'webhook'];
    if (!validTypes.includes(type)) {
      return sendError(req, res, 400, 'Invalid type. Must be one of: ' + validTypes.join(', '));
    }

    const template = await vulnerabilityAlertingService.createNotificationTemplate({
      name,
      type,
      subject: subject || '',
      body,
      variables: variables || []
    });

    sendOk(req, res, template, { status: 201 });

  } catch (error) {
    console.error('Error creating notification template:', error);
    sendError(req, res, 500, 'Failed to create notification template');
  }
});

// Vulnerability Remediation Endpoints

/**
 * GET /api/security/remediation/tickets
 * Get remediation tickets for the user
 */
router.get('/remediation/tickets', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { status, priority, severity, assignedTo, tags, limit = 50, offset = 0 } = req.query;

    const filters: any = {
      limit: parseInt(limit as string),
      offset: parseInt(offset as string)
    };

    if (status) {
      filters.status = Array.isArray(status) ? status : [status];
    }

    if (priority) {
      filters.priority = Array.isArray(priority) ? priority : [priority];
    }

    if (severity) {
      filters.severity = Array.isArray(severity) ? severity : [severity];
    }

    if (assignedTo) {
      filters.assignedTo = assignedTo;
    }

    if (tags) {
      filters.tags = Array.isArray(tags) ? tags : [tags];
    }

    const result = await vulnerabilityRemediationService.getRemediationTickets(userId, filters);

    sendOk(req, res, {
        tickets: result.tickets,
        pagination: {
          total: result.total,
          limit: filters.limit,
          offset: filters.offset,
          hasMore: filters.offset + filters.limit < result.total
        }
      });

  } catch (error) {
    console.error('Error fetching remediation tickets:', error);
    sendError(req, res, 500, 'Failed to fetch remediation tickets');
  }
});

/**
 * POST /api/security/remediation/tickets
 * Create a remediation ticket from a vulnerability
 */
router.post('/remediation/tickets', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { vulnerability, scanId, assignedTo, priority, dueDate, tags, notes } = req.body;

    // Validate required fields
    if (!vulnerability || !scanId) {
      return sendError(req, res, 400, 'Vulnerability and scan ID are required');
    }

    // Validate vulnerability object
    if (!vulnerability.id || !vulnerability.title || !vulnerability.severity) {
      return sendError(req, res, 400, 'Invalid vulnerability object. Must include id, title, and severity');
    }

    const options: any = {};

    if (assignedTo) options.assignedTo = assignedTo;
    if (priority) options.priority = priority;
    if (dueDate) options.dueDate = new Date(dueDate);
    if (tags) options.tags = Array.isArray(tags) ? tags : [tags];
    if (notes) options.notes = notes;

    const ticket = await vulnerabilityRemediationService.createRemediationTicket(
      userId,
      vulnerability,
      scanId,
      options
    );

    sendOk(req, res, ticket, { status: 201 });

  } catch (error) {
    console.error('Error creating remediation ticket:', error);
    sendError(req, res, 500, 'Failed to create remediation ticket');
  }
});

/**
 * POST /api/security/remediation/tickets/bulk
 * Bulk create remediation tickets from scan results
 */
router.post('/remediation/tickets/bulk', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { scanId, vulnerabilities, autoAssign, defaultAssignee, priorityOverride, tags } = req.body;

    // Validate required fields
    if (!scanId || !vulnerabilities || !Array.isArray(vulnerabilities)) {
      return sendError(req, res, 400, 'Scan ID and vulnerabilities array are required');
    }

    if (vulnerabilities.length === 0) {
      return sendError(req, res, 400, 'At least one vulnerability is required');
    }

    const options: any = {};
    if (autoAssign) options.autoAssign = autoAssign;
    if (defaultAssignee) options.defaultAssignee = defaultAssignee;
    if (priorityOverride) options.priorityOverride = priorityOverride;
    if (tags) options.tags = Array.isArray(tags) ? tags : [tags];

    const tickets = await vulnerabilityRemediationService.bulkCreateTickets(
      userId,
      scanId,
      vulnerabilities,
      options
    );

    sendOk(req, res, {
        tickets,
        count: tickets.length
      }, { status: 201 });

  } catch (error) {
    console.error('Error bulk creating remediation tickets:', error);
    sendError(req, res, 500, 'Failed to bulk create remediation tickets');
  }
});

/**
 * PUT /api/security/remediation/tickets/:id
 * Update a remediation ticket
 */
router.put('/remediation/tickets/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
    const updates = req.body;

    // Validate ticket ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid ticket ID');
    }

    // Parse date fields if provided
    if (updates.dueDate) {
      updates.dueDate = new Date(updates.dueDate);
    }

    const updatedTicket = await vulnerabilityRemediationService.updateRemediationTicket(id, updates);

    if (!updatedTicket) {
      return sendError(req, res, 404, 'Remediation ticket not found');
    }

    sendOk(req, res, updatedTicket);

  } catch (error) {
    console.error('Error updating remediation ticket:', error);
    sendError(req, res, 500, 'Failed to update remediation ticket');
  }
});

/**
 * POST /api/security/remediation/tickets/:id/notes
 * Add a note to a remediation ticket
 */
router.post('/remediation/tickets/:id/notes', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;
    const { content, isInternal = false } = req.body;

    // Validate ticket ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid ticket ID');
    }

    // Validate content
    if (!content || typeof content !== 'string') {
      return sendError(req, res, 400, 'Note content is required');
    }

    const note = await vulnerabilityRemediationService.addNote(id, userId, content, isInternal);

    if (!note) {
      return sendError(req, res, 404, 'Remediation ticket not found');
    }

    sendOk(req, res, note, { status: 201 });

  } catch (error) {
    console.error('Error adding note to remediation ticket:', error);
    sendError(req, res, 500, 'Failed to add note to remediation ticket');
  }
});

/**
 * GET /api/security/remediation/tickets/:id/progress
 * Get remediation progress for a ticket
 */
router.get('/remediation/tickets/:id/progress', async (req, res) => {
  try {
    const id = param(req, 'id');

    // Validate ticket ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid ticket ID');
    }

    const progress = await vulnerabilityRemediationService.getProgress(id);

    if (!progress) {
      return sendError(req, res, 404, 'Progress tracking not found for this ticket');
    }

    sendOk(req, res, progress);

  } catch (error) {
    console.error('Error fetching remediation progress:', error);
    sendError(req, res, 500, 'Failed to fetch remediation progress');
  }
});

/**
 * PUT /api/security/remediation/tickets/:id/progress
 * Update remediation progress for a ticket
 */
router.put('/remediation/tickets/:id/progress', async (req, res) => {
  try {
    const id = param(req, 'id');
    const { completedSteps, currentStep, blockers, estimatedCompletion } = req.body;

    // Validate ticket ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid ticket ID');
    }

    const updates: any = {};
    if (completedSteps !== undefined) updates.completedSteps = parseInt(completedSteps);
    if (currentStep) updates.currentStep = currentStep;
    if (blockers) updates.blockers = Array.isArray(blockers) ? blockers : [blockers];
    if (estimatedCompletion) updates.estimatedCompletion = new Date(estimatedCompletion);

    const progress = await vulnerabilityRemediationService.updateProgress(id, updates);

    if (!progress) {
      return sendError(req, res, 404, 'Progress tracking not found for this ticket');
    }

    sendOk(req, res, progress);

  } catch (error) {
    console.error('Error updating remediation progress:', error);
    sendError(req, res, 500, 'Failed to update remediation progress');
  }
});

/**
 * GET /api/security/remediation/metrics
 * Get remediation metrics for the user
 */
router.get('/remediation/metrics', async (req, res) => {
  try {
    const userId = req.user!.id;
    const timeframe = (req.query.timeframe as string) || '30d';

    // Validate timeframe
    const validTimeframes = ['7d', '30d', '90d'];
    if (!validTimeframes.includes(timeframe)) {
      return sendError(req, res, 400, 'Invalid timeframe. Must be one of: ' + validTimeframes.join(', '));
    }

    const metrics = await vulnerabilityRemediationService.getRemediationMetrics(userId, timeframe as any);

    sendOk(req, res, metrics);

  } catch (error) {
    console.error('Error fetching remediation metrics:', error);
    sendError(req, res, 500, 'Failed to fetch remediation metrics');
  }
});

/**
 * GET /api/security/remediation/templates
 * Get available remediation templates
 */
router.get('/remediation/templates', async (req, res) => {
  try {
    const templates = vulnerabilityRemediationService.getRemediationTemplates();

    sendOk(req, res, {
        templates,
        total: templates.length
      });

  } catch (error) {
    console.error('Error fetching remediation templates:', error);
    sendError(req, res, 500, 'Failed to fetch remediation templates');
  }
});

/**
 * GET /api/security/remediation/templates/:id
 * Get a specific remediation template
 */
router.get('/remediation/templates/:id', async (req, res) => {
  try {
    const id = param(req, 'id');

    // Validate template ID
    if (!id || typeof id !== 'string') {
      return sendError(req, res, 400, 'Invalid template ID');
    }

    const template = vulnerabilityRemediationService.getRemediationTemplate(id);

    if (!template) {
      return sendError(req, res, 404, 'Remediation template not found');
    }

    sendOk(req, res, template);

  } catch (error) {
    console.error('Error fetching remediation template:', error);
    sendError(req, res, 500, 'Failed to fetch remediation template');
  }
});

/**
 * POST /api/security/remediation/templates
 * Create a custom remediation template
 */
router.post('/remediation/templates', async (req, res) => {
  try {
    const { name, description, vulnerabilityType, severity, steps, estimatedEffort, requiredSkills, tools, references } = req.body;

    // Validate required fields
    if (!name || !vulnerabilityType || !severity || !steps) {
      return sendError(req, res, 400, 'Name, vulnerability type, severity, and steps are required');
    }

    // Validate steps array
    if (!Array.isArray(steps) || steps.length === 0) {
      return sendError(req, res, 400, 'At least one step is required');
    }

    const template = await vulnerabilityRemediationService.createRemediationTemplate({
      name,
      description: description || '',
      vulnerabilityType,
      severity,
      steps,
      estimatedEffort: estimatedEffort || 0,
      requiredSkills: requiredSkills || [],
      tools: tools || [],
      references: references || []
    });

    sendOk(req, res, template, { status: 201 });

  } catch (error) {
    console.error('Error creating remediation template:', error);
    sendError(req, res, 500, 'Failed to create remediation template');
  }
});

/**
 * POST /api/security/remediation/report
 * Generate remediation report for a specific period
 */
router.post('/remediation/report', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { startDate, endDate } = req.body;

    // Validate required fields
    if (!startDate || !endDate) {
      return sendError(req, res, 400, 'Start date and end date are required');
    }

    // Validate dates
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return sendError(req, res, 400, 'Invalid date format');
    }

    if (start >= end) {
      return sendError(req, res, 400, 'Start date must be before end date');
    }

    const report = await vulnerabilityRemediationService.generateRemediationReport(
      userId,
      { startDate: start, endDate: end }
    );

    sendOk(req, res, report);

  } catch (error) {
    console.error('Error generating remediation report:', error);
    sendError(req, res, 500, 'Failed to generate remediation report');
  }
});

export default router;
