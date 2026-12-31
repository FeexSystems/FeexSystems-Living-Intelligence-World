import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import DashboardLayout from "@/components/DashboardLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Shield, AlertTriangle, CheckCircle, Clock, Activity, BarChart3, ShieldCheck } from 'lucide-react';
import { ScanInitiationForm } from '@/components/security/ScanInitiationForm';
import { VulnerabilityDashboard } from '@/components/security/VulnerabilityDashboard';
import { ScanHistory } from '@/components/security/ScanHistory';
import { ComplianceReporting } from '@/components/security/ComplianceReporting';
import { SecurityAnalytics } from '@/components/security/SecurityAnalytics';
import { RemediationTracking } from '@/components/security/RemediationTracking';
import { fetchWorldMetrics } from '@/lib/worldModelClient';

interface DashboardVulnerability {
  vulnerability: {
    id: string;
    title: string;
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    affectedComponents?: string[];
  };
  scanId: string;
  scanDate: string;
  targetInfo?: { type: string; value: string };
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

export default function SecurityPage() {
  const [scanFormOpen, setScanFormOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  const { data: metrics } = useQuery({
    queryKey: ['world-model-metrics'],
    queryFn: fetchWorldMetrics,
  });

  // Real scan-backed data: completed SecurityScan records aggregated by
  // /api/security/dashboard. No scan records → explicit empty state, never
  // fabricated scores or findings (F02).
  const { data: dashboard, isLoading: dashboardLoading, isError: dashboardError } = useQuery({
    queryKey: ['security-dashboard', '30d'],
    queryFn: async () => {
      const res = await fetch('/api/security/dashboard?timeframe=30d');
      if (!res.ok) throw new Error('Failed to fetch security dashboard');
      const json = await res.json();
      return json.data as SecurityDashboardData | undefined;
    },
  });

  const summary = dashboard?.summary;
  const hasScanData = (summary?.totalVulnerabilities ?? 0) > 0 || (dashboard?.recentVulnerabilities?.length ?? 0) > 0;

  return (
    <DashboardLayout>
      <div className="container mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">Security Center</h2>
            <p className="text-muted-foreground">
              Scan for vulnerabilities, track compliance, and manage security risks
            </p>
          </div>
          <Button onClick={() => setScanFormOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            New Security Scan
          </Button>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-6">
            <TabsTrigger value="overview" className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="vulnerabilities" className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              Vulnerabilities
            </TabsTrigger>
            <TabsTrigger value="scans" className="flex items-center gap-2">
              <Shield className="h-4 w-4" />
              Scans
            </TabsTrigger>
            <TabsTrigger value="compliance" className="flex items-center gap-2">
              <CheckCircle className="h-4 w-4" />
              Compliance
            </TabsTrigger>
            <TabsTrigger value="remediation" className="flex items-center gap-2">
              <Clock className="h-4 w-4" />
              Remediation
            </TabsTrigger>
            <TabsTrigger value="analytics" className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4" />
              Analytics
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-6">
            {dashboardError && (
              <Card className="border-amber-500/40">
                <CardContent className="pt-6 text-sm text-amber-200/90 font-mono">
                  Security scan data is unavailable — the dashboard service could not be reached.
                  No scores or findings are shown because none could be verified.
                </CardContent>
              </Card>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 font-mono">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-[10px] font-medium">
                    World Model Artifact Records
                  </CardTitle>
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-mono font-semibold text-white">{metrics?.evidenceAnchorCount ?? "—"}</div>
                  <div className="flex items-center gap-2 mt-2">
                    <Badge variant="outline" className="text-[10px] border-white/20 text-white/70">
                      Graph records · not scan-verified
                    </Badge>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-[10px] font-medium">
                    Open Vulnerabilities (30d)
                  </CardTitle>
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-mono font-semibold text-white">
                    {dashboardLoading ? "…" : summary ? summary.totalVulnerabilities : "—"}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {summary
                      ? `${summary.criticalCount} critical · ${summary.highCount} high · ${summary.newThisWeek} new this week`
                      : "No completed scans in window"}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-[10px] font-medium">
                    Scan Coverage
                  </CardTitle>
                  <Activity className="h-4 w-4 text-white" />
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-mono font-semibold text-white">
                    {dashboardLoading ? "…" : dashboard ? "SEE SCANS TAB" : "—"}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Completed scan records · 30d window
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-[10px] font-medium">
                    Compliance Assessments
                  </CardTitle>
                  <CheckCircle className="h-4 w-4 text-white/60" />
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-mono font-semibold text-white">NO DATA</div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    No stored compliance assessments on record
                  </p>
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Recent Vulnerabilities</CardTitle>
                  <CardDescription>
                    Latest findings from completed security scans (30d)
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {dashboardLoading ? (
                    <div className="p-8 text-center text-sm text-muted-foreground">Loading scan data…</div>
                  ) : dashboardError ? (
                    <div className="p-8 text-center text-sm text-amber-200/80">Scan data unavailable.</div>
                  ) : !hasScanData ? (
                    <EmptyState
                      className="border-0 bg-transparent p-8"
                      title="No vulnerabilities recorded in completed scans."
                      description="Run a security scan to populate this view."
                    />
                  ) : (
                    <div className="space-y-4">
                      {(dashboard?.recentVulnerabilities ?? []).slice(0, 5).map((vuln) => (
                        <div key={vuln.vulnerability.id} className="flex items-center justify-between p-3 border rounded-lg">
                          <div className="flex-1">
                            <div className="font-medium">{vuln.vulnerability.title}</div>
                            <div className="text-[10px] text-muted-foreground">
                              {vuln.vulnerability.affectedComponents?.[0] || vuln.targetInfo?.value || vuln.scanId}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                vuln.vulnerability.severity === 'critical' ? 'destructive' :
                                  vuln.vulnerability.severity === 'high' ? 'secondary' : 'outline'
                              }
                            >
                              {vuln.vulnerability.severity.toUpperCase()}
                            </Badge>
                            <span className="text-[10px] text-muted-foreground">
                              {vuln.scanDate ? new Date(vuln.scanDate).toLocaleDateString() : "—"}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Severity Distribution</CardTitle>
                  <CardDescription>
                    Findings by severity across completed scans (30d)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {dashboardLoading ? (
                    <div className="p-8 text-center text-sm text-muted-foreground">Loading scan data…</div>
                  ) : dashboardError || !dashboard ? (
                    <div className="p-8 text-center text-sm text-amber-200/80">Scan data unavailable.</div>
                  ) : (
                    SEVERITY_ORDER.map((sev) => {
                      const row = dashboard.severityDistribution?.find((d) => d.severity === sev);
                      const count = row?.count ?? 0;
                      return (
                        <div key={sev} className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-medium capitalize">{sev}</span>
                            <Badge variant={sev === 'critical' ? 'destructive' : sev === 'high' ? 'secondary' : 'outline'}>
                              {count}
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
                    })
                  )}
                  <p className="text-[10px] text-muted-foreground pt-2">
                    Source: completed security scans · derived from scan results, not a compliance audit
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Quick Actions</CardTitle>
                <CardDescription>
                  Common security tasks and shortcuts
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <Button
                  variant="outline"
                  className="h-20 flex-col gap-2"
                  onClick={() => setScanFormOpen(true)}
                >
                  <Shield className="h-6 w-6" />
                  <span>Start Vulnerability Scan</span>
                </Button>
                <Button
                  variant="outline"
                  className="h-20 flex-col gap-2"
                  onClick={() => setActiveTab('compliance')}
                >
                  <CheckCircle className="h-6 w-6" />
                  <span>Check Compliance</span>
                </Button>
                <Button
                  variant="outline"
                  className="h-20 flex-col gap-2"
                  onClick={() => setActiveTab('remediation')}
                >
                  <Clock className="h-6 w-6" />
                  <span>Track Remediation</span>
                </Button>
                <Button
                  variant="outline"
                  className="h-20 flex-col gap-2"
                  onClick={() => setActiveTab('analytics')}
                >
                  <BarChart3 className="h-6 w-6" />
                  <span>View Analytics</span>
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="vulnerabilities">
            <VulnerabilityDashboard />
          </TabsContent>

          <TabsContent value="scans">
            <ScanHistory />
          </TabsContent>

          <TabsContent value="compliance">
            <ComplianceReporting />
          </TabsContent>

          <TabsContent value="remediation">
            <RemediationTracking />
          </TabsContent>

          <TabsContent value="analytics">
            <SecurityAnalytics />
          </TabsContent>
        </Tabs>

        <ScanInitiationForm
          open={scanFormOpen}
          onOpenChange={setScanFormOpen}
        />
      </div>
    </DashboardLayout>
  );
}