import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuthContext } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  LayoutDashboard,
  Users,
  Shield,
  Code,
  Bot,
  Settings,
  LogOut,
  User,
  Menu,
  X,
  CreditCard,
  Activity,
  BarChart3,
  FileText,
  ChevronLeft,
  ChevronRight,
  Terminal,
  Globe,
  Megaphone,
  Database,
  Cpu,
} from 'lucide-react';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { ConnectionStatusIndicator } from '@/components/realtime/RealtimeStatusIndicator';
import { Breadcrumbs } from '@/components/navigation';
import { FeexHorizontalLockup } from '@/components/FeexLogo';
import { NoirStatusBar } from '@/components/noir';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

const navigation = [
  { name: 'Dashboard Overview', href: '/dashboard', icon: LayoutDashboard, description: 'Overview & stats' },
  { name: 'Spatial Galaxy', href: '/world', icon: Globe, description: '3D Knowledge Graph' },
  { name: 'Omni Command', href: '/omni', icon: Terminal, description: 'World Model Stage' },
  { name: 'AI Services', href: '/dashboard/ai-services', icon: Bot, description: 'AI-powered tools' },
];

const subNavigation = [
  { name: 'Autonomous Ops', href: '/dashboard/autonomous-ops', icon: Cpu, description: 'FEEX-COMMAND control plane' },
  { name: 'Marketing', href: '/dashboard/marketing', icon: Megaphone, description: 'Gaps, decay & opportunities' },
  { name: 'DevOps', href: '/dashboard/devops', icon: Code, description: 'CI/CD & deployments' },
  { name: 'Security', href: '/dashboard/security', icon: Shield, description: 'Scans & compliance' },
  { name: 'Teams', href: '/dashboard/teams', icon: Users, description: 'Team management' },
  { name: 'Analytics', href: '/dashboard/analytics', icon: BarChart3, description: 'Usage insights' },
  { name: 'Billing', href: '/dashboard/billing', icon: CreditCard, description: 'Plans & invoices' },
  { name: 'Settings', href: '/dashboard/settings', icon: Settings, description: 'Preferences' },
];

const adminNavigation = [
  { name: 'Admin Dashboard', href: '/admin', icon: BarChart3 },
  { name: 'User Management', href: '/admin/users', icon: Users },
  { name: 'System Health', href: '/admin/health', icon: Activity },
  { name: 'Security Monitoring', href: '/admin/security', icon: Shield },
  { name: 'Subscriptions', href: '/admin/subscriptions', icon: CreditCard },
  { name: 'Audit Logs', href: '/admin/audit-logs', icon: FileText },
  { name: 'World Model', href: '/admin/world-model', icon: Database },
];

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const { user, logout } = useAuthContext();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleBack = () => {
    if (location.pathname === '/dashboard') {
      navigate('/');
    } else {
      navigate(-1);
    }
  };

  const isActive = (href: string) => {
    if (href === '/dashboard' || href === '/admin') {
      return location.pathname === href;
    }
    if (href === '/dashboard/ai-services') {
      return (
        location.pathname === '/dashboard/ai' ||
        location.pathname === '/dashboard/ai-services' ||
        location.pathname === '/dashboard/ai-agents' ||
        location.pathname === '/dashboard/ai-observability' ||
        location.pathname.startsWith('/dashboard/ai/')
      );
    }
    return location.pathname === href || location.pathname.startsWith(`${href}/`);
  };

  const canGoBack = location.pathname !== '/dashboard';
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';

  const getPageTitle = () => {
    const current = navigation.find((item) => isActive(item.href));
    if (current) return current.name;
    const subCurrent = subNavigation.find((item) => isActive(item.href));
    if (subCurrent) return subCurrent.name;
    const adminCurrent = adminNavigation.find((item) => isActive(item.href));
    if (adminCurrent) return adminCurrent.name;
    if (location.pathname.includes('/profile')) return 'Profile';
    return 'Dashboard';
  };

  const navItemClass = (active: boolean) =>
    `w-full ${sidebarCollapsed ? 'justify-center px-2' : 'justify-start'} h-8 rounded-[5px] text-xs font-medium transition-colors border ${
      active
        ? 'bg-white/[0.08] text-white border-white/20 hover:bg-white/[0.12] hover:text-white'
        : 'border-transparent text-white/60 hover:text-white hover:bg-white/[0.04]'
    }`;

  return (
    <div className="noir-workbench relative flex min-h-dvh w-full flex-col bg-[#000000] text-white antialiased selection:bg-white selection:text-black">
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation sidebar"
          className="fixed inset-0 z-40 bg-black/70 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        aria-label="Workspace navigation sidebar"
        className={`fixed inset-y-0 left-0 z-50 bg-[#050505] border-r border-white/[0.08] transform transition-all duration-200 ease-out ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'w-14' : 'w-60'}`}
      >
        <div className="flex h-full flex-col">
          {/* Logo header */}
          <div className="flex h-12 shrink-0 items-center justify-between px-3 border-b border-white/[0.08]">
            <div className="flex items-center min-w-0">
              {sidebarCollapsed ? (
                <div className="flex items-center justify-center w-full">
                  <img
                    src="/media/brand/FX_logo_square_transparent.png"
                    alt="FX"
                    className="w-6 h-6 rounded-[4px]"
                  />
                </div>
              ) : (
                <FeexHorizontalLockup markSize={20} showSubtitle={false} />
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="hidden lg:flex h-7 w-7 p-0 text-white/60 hover:text-white hover:bg-white/[0.06]"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              >
                {sidebarCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close navigation sidebar"
                className="lg:hidden h-7 w-7 p-0 text-white/60 hover:text-white hover:bg-white/[0.06]"
                onClick={() => setSidebarOpen(false)}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Navigation */}
          <nav aria-label="Dashboard sections" className="flex-1 space-y-0.5 px-2 py-3 noir-scroll">
            <div className="space-y-0.5">
              {navigation.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Button
                    key={item.name}
                    type="button"
                    variant="ghost"
                    aria-current={active ? 'page' : undefined}
                    className={navItemClass(active)}
                    onClick={() => {
                      navigate(item.href);
                      setSidebarOpen(false);
                    }}
                    title={sidebarCollapsed ? item.name : undefined}
                  >
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${sidebarCollapsed ? '' : 'mr-2.5'}`} aria-hidden="true" />
                    {!sidebarCollapsed && <span className="truncate">{item.name}</span>}
                  </Button>
                );
              })}
            </div>

            <div className="pt-3 mt-3 border-t border-white/[0.08] space-y-0.5">
              {!sidebarCollapsed && (
                <div className="px-2.5 py-1.5 font-mono text-[10px] font-semibold text-white/60 uppercase tracking-[0.16em]">
                  Services
                </div>
              )}
              {subNavigation.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Button
                    key={item.name}
                    type="button"
                    variant="ghost"
                    aria-current={active ? 'page' : undefined}
                    className={navItemClass(active)}
                    onClick={() => {
                      navigate(item.href);
                      setSidebarOpen(false);
                    }}
                    title={sidebarCollapsed ? item.name : undefined}
                  >
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${sidebarCollapsed ? '' : 'mr-2.5'}`} aria-hidden="true" />
                    {!sidebarCollapsed && <span className="truncate">{item.name}</span>}
                  </Button>
                );
              })}
            </div>

            {isAdmin && (
              <div className="pt-3 mt-3 border-t border-white/[0.08] space-y-0.5">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1.5 font-mono text-[10px] font-semibold text-white/60 uppercase tracking-[0.16em]">
                    Admin
                  </div>
                )}
                {adminNavigation.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <Button
                      key={item.name}
                      type="button"
                      variant="ghost"
                      aria-current={active ? 'page' : undefined}
                      className={navItemClass(active)}
                      onClick={() => {
                        navigate(item.href);
                        setSidebarOpen(false);
                      }}
                      title={sidebarCollapsed ? item.name : undefined}
                    >
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${sidebarCollapsed ? '' : 'mr-2.5'}`} aria-hidden="true" />
                      {!sidebarCollapsed && <span className="truncate">{item.name}</span>}
                    </Button>
                  );
                })}
              </div>
            )}
          </nav>

          {/* User Profile */}
          <div className="border-t border-white/[0.08] p-2.5 bg-[#050505]">
            {sidebarCollapsed ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" aria-label="Open account menu" className="w-full h-9 p-0 hover:bg-white/[0.06]">
                    <Avatar className="h-7 w-7">
                      <AvatarImage src={user?.profileImageUrl ?? undefined} alt={user?.firstName} />
                      <AvatarFallback className="bg-white text-black text-[10px] font-semibold">
                        {user?.firstName?.charAt(0)}{user?.lastName?.charAt(0)}
                      </AvatarFallback>
                    </Avatar>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="end" className="w-56 border-white/[0.12] bg-[#0a0a0a] text-white">
                  <DropdownMenuLabel>
                    <div className="flex flex-col space-y-1">
                      <p className="text-xs font-medium text-white">{user?.firstName} {user?.lastName}</p>
                      <p className="text-[11px] text-white/60">{user?.email}</p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator className="bg-white/[0.08]" />
                  <DropdownMenuItem onClick={() => navigate('/dashboard/profile')}>
                    <User className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    Profile
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/dashboard/settings')}>
                    <Settings className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    Settings
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-white/[0.08]" />
                  <DropdownMenuItem onClick={handleLogout} className="text-red-300">
                    <LogOut className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    Log out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex items-center space-x-2.5">
                <Avatar className="h-8 w-8">
                  <AvatarImage src={user?.profileImageUrl ?? undefined} alt={user?.firstName} />
                  <AvatarFallback className="bg-white text-black text-xs font-semibold">
                    {user?.firstName?.charAt(0)}{user?.lastName?.charAt(0)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-white truncate">
                    {user?.firstName} {user?.lastName}
                  </p>
                  <p className="text-[11px] text-white/60 truncate">
                    {user?.email}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" aria-label="Open account menu" className="h-7 w-7 p-0 text-white/60 hover:text-white hover:bg-white/[0.06]">
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56 border-white/[0.12] bg-[#0a0a0a] text-white">
                    <DropdownMenuLabel className="text-xs">My Account</DropdownMenuLabel>
                    <DropdownMenuSeparator className="bg-white/[0.08]" />
                    <DropdownMenuItem onClick={() => navigate('/dashboard/profile')}>
                      <User className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                      Profile
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate('/dashboard/settings')}>
                      <Settings className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                      Settings
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="bg-white/[0.08]" />
                    <DropdownMenuItem onClick={handleLogout} className="text-red-300">
                      <LogOut className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                      Log out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main shell column */}
      <div className={`flex flex-1 flex-col min-w-0 transition-all duration-200 ${sidebarCollapsed ? 'lg:pl-14' : 'lg:pl-60'}`}>
        {/* Sticky toolbar (role="region" to avoid nested banner inside App.tsx's role="main") */}
        <div
          role="region"
          aria-label="Dashboard toolbar"
          className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-x-3 border-b border-white/[0.08] bg-[#050505] px-3 sm:px-6 lg:px-8"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Open navigation sidebar"
            className="lg:hidden h-8 w-8 p-0 text-white/70 hover:text-white hover:bg-white/[0.06]"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
          </Button>

          {canGoBack && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Go back"
              className="h-8 w-8 p-0 text-white/60 hover:text-white hover:bg-white/[0.06]"
              onClick={handleBack}
              title="Go back"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </Button>
          )}

          <div className="flex-1 min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-white">
              {getPageTitle()}
            </h1>
            <Breadcrumbs className="mt-0.5 hidden sm:block" />
          </div>

          <div className="flex items-center gap-x-2 sm:gap-x-3 shrink-0">
            <div className="hidden sm:block">
              <ConnectionStatusIndicator />
            </div>

            <NotificationBell />

            {user?.role && (
              <Badge
                variant="outline"
                className="hidden sm:inline-flex rounded-[4px] border-white/[0.16] bg-[#111111] font-mono text-[10px] text-white/80"
              >
                {user.role}
              </Badge>
            )}
          </div>
        </div>

        {/* Page content (div — App.tsx already owns the single #main-content role="main") */}
        <div className="relative z-10 flex-1 py-5 sm:py-6">
          <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
            {children}
          </div>
        </div>

        <NoirStatusBar
          left={
            isAdmin && location.pathname.startsWith('/admin')
              ? 'Admin Control Plane · FEEXSYSTEMS'
              : 'Operations Workbench · FEEXSYSTEMS'
          }
          right={<span className="uppercase">{user?.role ?? 'AUTHENTICATED'}</span>}
          tone="ok"
        />
      </div>
    </div>
  );
}
