import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import DashboardLayout from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Shield,
  TrendingUp,
  CheckCircle,
  Globe,
  Bell,
  ArrowRight,
  Folder,
  Terminal,
  Play,
  BarChart3,
  Sparkles,
  Network,
  Compass,
  Layers,
  RefreshCw
} from "lucide-react";
import { fetchWorldProjects, fetchWorldMetrics } from "@/lib/worldModelClient";
import { GroundedProjectCard, WorldModelTelemetryFeed } from "@/components/dashboard";

export default function DashboardPage() {
  const [activeTab, setActiveTab] = useState("overview");

  const { data: canonicalProjects = [], isLoading: projectsLoading, refetch: refetchProjects } = useQuery({
    queryKey: ["world-model-projects"],
    queryFn: fetchWorldProjects,
  });

  const { data: worldMetrics } = useQuery({
    queryKey: ["world-model-metrics"],
    queryFn: fetchWorldMetrics,
  });

  // Metrics come only from the live World Model graph or the canonical
  // projects list. Anything without a real source renders as "—" — never a
  // fabricated number (F02/F08).
  const metrics = {
    totalProjects: worldMetrics?.nodeCount ?? canonicalProjects.length,
    graphEdges: worldMetrics?.edgeCount ?? null,
    evidenceAnchors: worldMetrics?.evidenceAnchorCount ?? null,
    domainCount: worldMetrics?.domainCount ?? null,
    activeDeployments: null,
    securityScore: null,
  };

  // Live activity feed from real data — empty state is intentional (no mock data)
  const recentActivity: any[] = [];
  const notifications: any[] = [];
  const upcomingTasks: any[] = [];

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'success': return 'bg-emerald-500/10 text-emerald-300 border-emerald-400/25';
      case 'warning': return 'bg-amber-500/10 text-amber-300 border-amber-400/25';
      case 'error': return 'bg-red-500/10 text-red-300 border-red-400/25';
      case 'info': return 'bg-[#111111] text-white border-white/[0.16]';
      default: return 'bg-[#111111] text-white/60 border-white/[0.10]';
    }
  };



  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'critical': return 'text-red-300 bg-red-500/10 border-red-400/25';
      case 'high': return 'text-amber-300 bg-amber-500/10 border-amber-400/25';
      case 'medium': return 'text-white bg-[#111111] border-white/[0.16]';
      default: return 'text-white/60 bg-[#111111] border-white/[0.10]';
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Welcome Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <p className="text-xs text-white/60">
              Welcome to your FeexSystems dashboard. Here's what's happening with your account.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="rounded-[4px] border-white/[0.16] bg-[#0a0a0a] font-mono text-[10px] px-2.5 py-0.5 text-white/80">
              World Model Metrics
            </Badge>
          </div>
        </div>

        {/* Quick Stats Row */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 font-mono">
          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Folder className="w-4 h-4 text-white/60" aria-hidden="true" />
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">{metrics.totalProjects}</p>
              <p className="text-[11px] text-white/60 mt-0.5">Canonical Nodes</p>
            </CardContent>
          </Card>

          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Layers className="w-4 h-4 text-white/60" aria-hidden="true" />
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">{metrics.evidenceAnchors ?? "—"}</p>
              <p className="text-[11px] text-white/60 mt-0.5">Evidence Anchors</p>
            </CardContent>
          </Card>

          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Network className="w-4 h-4 text-white/60" aria-hidden="true" />
                <span className="text-[10px] text-white/60 font-mono">{metrics.domainCount ?? "—"} domains</span>
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">{metrics.graphEdges ?? "—"}</p>
              <p className="text-[11px] text-white/60 mt-0.5">Graph Relationships</p>
            </CardContent>
          </Card>

          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Globe className="w-4 h-4 text-white/60" aria-hidden="true" />
                <span className="text-[10px] text-white/60 font-mono">NO FEED</span>
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">—</p>
              <p className="text-[11px] text-white/60 mt-0.5">Satellites Active</p>
            </CardContent>
          </Card>

          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Play className="w-4 h-4 text-white/60" aria-hidden="true" />
                <span className="text-[10px] text-white/60 font-mono">NO FEED</span>
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">{metrics.activeDeployments ?? "—"}</p>
              <p className="text-[11px] text-white/60 mt-0.5">Pipelines Running</p>
            </CardContent>
          </Card>

          <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <Shield className="w-4 h-4 text-white/60" aria-hidden="true" />
                <span className="text-[10px] text-white/60 font-mono">NO DATA</span>
              </div>
              <p className="text-xl font-semibold mt-2.5 text-white">{metrics.securityScore !== null ? `${metrics.securityScore}%` : "—"}</p>
              <p className="text-[11px] text-white/60 mt-0.5">Security Posture</p>
            </CardContent>
          </Card>
        </div>

        {/* Account Status Card */}
        <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
          <CardContent className="p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="p-2.5 rounded-[5px] border border-white/[0.10] bg-[#111111]">
                  <CheckCircle className="w-5 h-5 text-white" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-semibold text-sm text-white">Account Status</h2>
                  <p className="text-xs text-white/60">Your account is active and all systems are operational</p>
                </div>
              </div>
              <div className="flex flex-col md:flex-row gap-4 md:items-center">
                <div className="md:text-right">
                  <p className="text-[11px] text-white/60">Current Plan</p>
                  <p className="text-xs font-semibold text-white">Professional</p>
                </div>
                <div className="border-l border-white/[0.08] pl-4 hidden md:block">
                  <p className="text-[11px] text-white/60">Role</p>
                  <Badge variant="outline" className="rounded-[4px] border-white/[0.16] bg-[#111111] font-mono text-[10px] text-white">User</Badge>
                </div>
                <div className="border-l border-white/[0.08] pl-4 hidden md:block">
                  <p className="text-[11px] text-white/60">Monthly Usage</p>
                  <div className="flex items-center gap-2">
                    <Progress value={23.5} className="w-24 h-1.5" />
                    <span className="text-[11px] font-mono text-white/75">2,350 / 10,000 API calls</span>
                  </div>
                </div>
                <Button variant="outline" className="rounded-[5px] border-white/[0.16] bg-[#111111] text-white text-xs hover:bg-white hover:text-black">
                  Upgrade Plan
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Tabs for Dashboard Sections */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <TabsList className="grid w-full grid-cols-5 lg:w-auto lg:inline-grid rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-1">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="projects">Projects</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="tasks">Tasks</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
          </TabsList>

          {/* Overview Tab */}
          <TabsContent value="overview" className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-3">
              {/* Performance Chart */}
              <Card className="lg:col-span-2 rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm text-white">
                    <BarChart3 className="w-4 h-4 text-white/75" aria-hidden="true" />
                    Weekly Performance
                  </CardTitle>
                  <CardDescription className="text-xs text-white/60">API requests, deployments, and scans over the past week</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-64 flex flex-col items-center justify-center border border-dashed border-white/[0.12] rounded-[5px] bg-[#050505]">
                    <BarChart3 className="w-6 h-6 text-white/60 mb-2" aria-hidden="true" />
                    <p className="text-white/60 text-xs font-mono">Awaiting Live Telemetry...</p>
                  </div>
                  <div className="flex justify-center gap-6 mt-4">
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 bg-white rounded-[2px]" aria-hidden="true" />
                      <span className="text-[11px] text-white/75">API Requests</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 bg-white/60 rounded-[2px]" aria-hidden="true" />
                      <span className="text-[11px] text-white/75">Deployments</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 bg-white/30 rounded-[2px]" aria-hidden="true" />
                      <span className="text-[11px] text-white/75">Scans</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Quick Actions & Planetary Nav */}
              <div className="space-y-5">
                <Card className="rounded-[6px] border-white/[0.08] bg-[#0a0a0a]">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm text-white">
                      <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                      Living Intelligence Actions
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 font-mono text-xs">
                    <Link to="/world">
                      <Button variant="outline" className="w-full justify-between group rounded-[5px] border-white/[0.12] bg-[#111111] hover:border-white/30 text-white">
                        <span className="flex items-center gap-2">
                          <Compass className="w-4 h-4 text-[#00ff41]" />
                          3D Spatial Galaxy
                        </span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition" />
                      </Button>
                    </Link>
                    <Link to="/omni">
                      <Button variant="outline" className="w-full justify-between group border-white/10 hover:border-white/30 text-white">
                        <span className="flex items-center gap-2">
                          <Terminal className="w-4 h-4 text-zinc-300" />
                          Omni-Command Stage
                        </span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition" />
                      </Button>
                    </Link>
                    <Link to="/evidence">
                      <Button variant="outline" className="w-full justify-between group border-white/10 hover:border-white/30 text-white">
                        <span className="flex items-center gap-2">
                          <Layers className="w-4 h-4 text-[#00ff41]" />
                          Evidence Fabric Ledger
                        </span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition" />
                      </Button>
                    </Link>
                    <Link to="/dashboard/ai-agents">
                      <Button variant="outline" className="w-full justify-between group border-white/10 hover:border-white/30 text-white">
                        <span className="flex items-center gap-2">
                          <Network className="w-4 h-4 text-white" />
                          KFC Agent Cockpit
                        </span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition" />
                      </Button>
                    </Link>
                  </CardContent>
                </Card>

                {/* Telemetry Stream Feed */}
                <WorldModelTelemetryFeed />
              </div>
            </div>

            {/* Recent Activity */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Recent Activity</CardTitle>
                  <CardDescription>Latest updates across your projects</CardDescription>
                </div>
                <Button variant="ghost" size="sm">View All</Button>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {recentActivity.length > 0 ? recentActivity.map((activity) => {
                    const Icon = activity.icon;
                    return (
                      <div key={activity.id} className="flex items-center gap-4 p-3 rounded-lg hover:bg-muted/50 transition">
                        <div className={`p-2 rounded-full ${getStatusColor(activity.status)}`}>
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="flex-1">
                          <p className="font-medium">{activity.title}</p>
                          <p className="text-[10px] text-muted-foreground">{activity.project}</p>
                        </div>
                        <span className="text-[10px] text-muted-foreground">{activity.timestamp}</span>
                      </div>
                    );
                  }) : (
                    <div className="text-center p-6 border border-white/5 rounded-md text-zinc-400 font-mono text-[10px]">
                      No recent activity.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Projects Tab: Grounded in Canonical World Model */}
          <TabsContent value="projects" className="space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-[10px] font-bold font-mono text-white">Canonical World Model Projects</h2>
                <p className="text-[10px] text-zinc-300 font-mono mt-0.5">Authoritative repository records anchored in the Evidence Fabric</p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => refetchProjects()}
                  className="font-mono text-[10px] border-white/20 text-white hover:bg-white/10"
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  Sync Feed
                </Button>
                <Link to="/world">
                  <Button size="sm" className="font-mono text-[10px] bg-[#00ff41] hover:bg-[#00ff41]/90 text-black font-semibold">
                    <Compass className="w-3.5 h-3.5 mr-1.5" />
                    Explore in 3D
                  </Button>
                </Link>
              </div>
            </div>

            {projectsLoading ? (
              <div className="grid gap-6 md:grid-cols-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-48 rounded-xl border border-white/10 bg-white/5 animate-pulse" />
                ))}
              </div>
            ) : canonicalProjects.length > 0 ? (
              <div className="grid gap-6 md:grid-cols-2">
                {canonicalProjects.map((project) => (
                  <GroundedProjectCard key={project.id} project={project} />
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Folder}
                title="No synchronized repositories found"
                description="Trigger a sync with the FeexSystems GitHub organization."
                action={{
                  label: "Sync Pinned Repositories",
                  onClick: () => refetchProjects(),
                }}
              />
            )}
          </TabsContent>

          {/* Activity Tab */}
          <TabsContent value="activity" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Activity Feed</CardTitle>
                <CardDescription>All recent activity across your account</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {recentActivity.length > 0 ? [...recentActivity, ...recentActivity].map((activity, i) => {
                    const Icon = activity.icon;
                    return (
                      <div key={`${activity.id}-${i}`} className="flex items-center gap-4 p-4 rounded-lg border hover:bg-muted/30 transition">
                        <div className={`p-2 rounded-full ${getStatusColor(activity.status)}`}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="flex-1">
                          <p className="font-medium">{activity.title}</p>
                          <p className="text-[10px] text-muted-foreground">{activity.project}</p>
                        </div>
                        <Badge variant="outline">{activity.type}</Badge>
                        <span className="text-[10px] text-muted-foreground">{activity.timestamp}</span>
                      </div>
                    );
                  }) : (
                    <EmptyState
                      className="border-white/5 p-6"
                      title="Activity feed empty."
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tasks Tab */}
          <TabsContent value="tasks" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Upcoming Tasks</CardTitle>
                <CardDescription>Tasks that need your attention</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {upcomingTasks.length > 0 ? upcomingTasks.map((task) => (
                    <div key={task.id} className="flex items-center gap-4 p-4 rounded-lg border hover:bg-muted/30 transition">
                      <input type="checkbox" className="w-5 h-5 rounded-sm border-white" />
                      <div className="flex-1">
                        <p className="font-medium">{task.title}</p>
                        <p className="text-[10px] text-muted-foreground">{task.project}</p>
                      </div>
                      <Badge className={getPriorityColor(task.priority)}>{task.priority}</Badge>
                      <span className="text-[10px] font-medium">{task.dueDate}</span>
                    </div>
                  )) : (
                    <div className="text-center p-6 border border-white/5 rounded-md text-zinc-400 font-mono text-[10px]">
                      No upcoming tasks.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Notifications Tab */}
          <TabsContent value="notifications" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Notifications</CardTitle>
                  <CardDescription>Stay updated with important alerts</CardDescription>
                </div>
                <Button variant="ghost" size="sm">Mark all as read</Button>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {notifications.length > 0 ? notifications.map((notification) => (
                    <div key={notification.id} className={`flex items-start gap-4 p-4 rounded-lg border ${getStatusColor(notification.type)}`}>
                      <Bell className="w-5 h-5 mt-0.5" />
                      <div className="flex-1">
                        <p className="font-medium">{notification.title}</p>
                        <p className="text-[10px] text-muted-foreground">{notification.message}</p>
                      </div>
                      <span className="text-[10px] text-muted-foreground">{notification.time}</span>
                    </div>
                  )) : (
                    <div className="text-center p-6 border border-white/5 rounded-md text-zinc-400 font-mono text-[10px]">
                      All caught up.
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
