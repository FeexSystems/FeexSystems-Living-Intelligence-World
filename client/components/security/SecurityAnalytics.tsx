import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Shield, AlertTriangle, Activity, BarChart3, TrendingDown, TrendingUp, Minus } from 'lucide-react';

interface DashboardVulnerability {
  vulnerability: {
    id: string;
    title: string;
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    affectedComponents?: string[];
  };
  scanId: string;
  scanDate: string;
}

interface SecurityDashboardData {
  summary: {
    totalVulnerabilities: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    infoCount: number;
    newThisWeek: number;
    trendPercentage: number;
  };
  severityDistribution: { severity: string; count: number; percentage: number }[];
  recentVulnerabilities: DashboardVulnerability[];
  topAffectedComponents: { component: string; vulnerabilityCount: number; criticalCount: number }[];
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'] as const;

/**
 * Security Analytics — renders only fields returned by
 * GET /api/security/dashboard (aggregates over completed SecurityScan
 * records). Metrics with no backing data (security score, compliance
 * frameworks, remediation timing, scan-duration trends) are omitted rather
 * than fabricated (F02).
 */
export function SecurityAnalytics() {
  const [timeRange, setTimeRange] = useState('30d');

  const { data: analytics, isLoading, isError } = useQuery({
    queryKey: ['security-analytics', timeRange],
    queryFn: async () => {
      const response = await fetch(`/api/security/dashboard?timeframe=${timeRange}`);
      if (!response.ok) throw new Error('Failed to fetch analytics');
      const res = await response.json();
      return res.data as SecurityDashboardData | undefined;
    }
  });

  if (isLoading) {
    return <div className="p-8 text-center">Loading analytics...</div>;
  }

  if (isError || !analytics) {
    return <div className="p-8 text-center text-amber-200/80">Security analytics unavailable — scan data could not be loaded.</div>;
  }

  const { summary, severityDistribution, topAffectedComponents } = analytics;
  const trend = summary.trendPercentage;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Security Analytics</h2>
          <p className="text-muted-foreground">
            Vulnerability metrics aggregated from completed security scans
          </p>
        </div>

        <Select value={timeRange} onValueChange={setTimeRange}>
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7d">Last 7 days</SelectItem>
            <SelectItem value="30d">Last 30 days</SelectItem>
            <SelectItem value="90d">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Vulnerabilities</CardTitle>
            <Shield className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.totalVulnerabilities}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {summary.newThisWeek} new this week
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Critical + High</CardTitle>
            <AlertTriangle className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.criticalCount + summary.highCount}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {summary.criticalCount} critical · {summary.highCount} high
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Medium + Low + Info</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.mediumCount + summary.lowCount + summary.infoCount}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {summary.mediumCount} medium · {summary.lowCount} low · {summary.infoCount} info
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Period-over-Period</CardTitle>
            {trend > 0 ? <TrendingUp className="h-4 w-4 text-red-500" /> :
              trend < 0 ? <TrendingDown className="h-4 w-4 text-green-500" /> :
                <Minus className="h-4 w-4 text-muted-foreground" />}
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{trend > 0 ? '+' : ''}{trend}%</div>
            <p className="text-xs text-muted-foreground mt-1">
              vs previous {timeRange} window
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5" />
              Severity Distribution
            </CardTitle>
            <CardDescription>
              Share of findings by severity in completed scans
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {SEVERITY_ORDER.map((sev) => {
              const row = severityDistribution?.find((d) => d.severity === sev);
              return (
                <div key={sev} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-medium capitalize">{sev}</span>
                    <Badge variant={sev === 'critical' ? 'destructive' : sev === 'high' ? 'secondary' : 'outline'}>
                      {row?.count ?? 0}
                    </Badge>
                  </div>
                  <div className="w-full bg-secondary rounded-full h-2">
                    <div
                      className={`h-2 rounded-full ${sev === 'critical' ? 'bg-red-500/80' : sev === 'high' ? 'bg-amber-500/70' : 'bg-zinc-500/60'}`}
                      style={{ width: `${row?.percentage ?? 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              Top Affected Components
            </CardTitle>
            <CardDescription>
              Components with the most recorded findings
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(topAffectedComponents ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No component data — run a security scan to populate this view.
              </div>
            ) : (
              <div className="space-y-3">
                {topAffectedComponents.slice(0, 8).map((c) => (
                  <div key={c.component} className="flex items-center justify-between">
                    <span className="text-sm font-medium truncate">{c.component}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {c.criticalCount > 0 && (
                        <Badge variant="destructive" className="text-xs">{c.criticalCount} critical</Badge>
                      )}
                      <span className="text-sm text-muted-foreground">{c.vulnerabilityCount}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="pt-6 text-xs text-muted-foreground">
          Source: GET /api/security/dashboard · aggregates over completed SecurityScan records ·
          security scores, compliance frameworks, and remediation timings are not computed and are not shown.
        </CardContent>
      </Card>
    </div>
  );
}
