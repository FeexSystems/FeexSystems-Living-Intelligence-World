import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import DashboardLayout from "@/components/DashboardLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertCircle, TrendingUp, DollarSign, Calendar, CheckCircle, Zap, Users, Shield, Code, Bot, Star, AlertTriangle, Loader2, Sparkles, Lock, Receipt } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { toast } from '@/hooks/use-toast';
import { apiClient, handleApiError } from '@/lib/api-client';
import { startPaystackCheckout, verifyPaystackReference } from '@/lib/services/paystack-client';

interface BillingPlan {
  id: string;
  name: string;
  description?: string | null;
  price: number; // cents
  currency: string;
  interval: string; // 'month' | 'year'
  intervalCount: number;
  features: Record<string, unknown>;
  trialPeriodDays?: number | null;
}

interface SubscriptionRecord {
  id: string;
  planId?: string;
  status: string;
  currentPeriodStart?: string;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd?: boolean;
  plan?: BillingPlan;
}

interface UsagePayload {
  aiRequestsCount?: number;
  deploymentCount?: number;
  securityScansCount?: number;
  storageUsed?: number | string;
  bandwidthUsed?: number | string;
}

const FEATURE_LABELS: Record<string, string> = {
  aiRequestsPerMonth: 'AI requests / month',
  deploymentsPerMonth: 'Deployments / month',
  securityScansPerMonth: 'Security scans / month',
  storageGB: 'Storage (GB)',
  teamMembers: 'Team members',
  support: 'Support',
  customDomains: 'Custom domains',
  advancedAnalytics: 'Advanced analytics',
  apiAccess: 'API access',
  webhooks: 'Webhooks',
  sso: 'SSO',
  customIntegrations: 'Custom integrations',
  onPremise: 'On-premise deployment',
};

function formatPlanFeatures(features: Record<string, unknown>): string[] {
  return Object.entries(features)
    .filter(([key]) => FEATURE_LABELS[key])
    .map(([key, value]) => {
      const label = FEATURE_LABELS[key];
      if (typeof value === 'number') {
        if (value === -1) return `Unlimited ${label.toLowerCase()}`;
        return `${value.toLocaleString()} ${label}`;
      }
      if (value === true) return label;
      if (typeof value === 'string' && value) return `${label}: ${value}`;
      return null;
    })
    .filter((f): f is string => Boolean(f));
}

function formatMoney(cents: number, currency = 'usd'): string {
  const amount = cents / 100;
  const formatted = amount.toLocaleString(undefined, { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  return currency.toLowerCase() === 'usd' ? `$${formatted}` : `${currency.toUpperCase()} ${formatted}`;
}

function bytesToGb(value: number | string | undefined): number {
  const n = typeof value === 'string' ? Number(value) : value ?? 0;
  return n / 1e9;
}

export default function BillingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verificationSuccess, setVerificationSuccess] = useState<string | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  const { data: plansData, isLoading: plansLoading } = useQuery({
    queryKey: ['subscription-plans'],
    queryFn: () => apiClient.get<{ data?: { plans?: BillingPlan[] } }>('/subscriptions/plans'),
  });
  const plans = plansData?.data?.plans ?? [];

  const { data: subData } = useQuery({
    queryKey: ['current-subscription'],
    queryFn: () => apiClient.get<{ data?: { subscription?: SubscriptionRecord | null } }>('/subscriptions/current'),
    enabled: !!user,
    retry: false,
  });
  const subscription = subData?.data?.subscription ?? null;

  const { data: usageData } = useQuery({
    queryKey: ['subscription-usage'],
    queryFn: () =>
      apiClient.get<{ data?: { limits?: Record<string, number>; usage?: UsagePayload; period?: string } }>(
        '/subscriptions/usage'
      ),
    enabled: !!user,
    retry: false,
  });
  const limits = usageData?.data?.limits ?? {};
  const usage = usageData?.data?.usage ?? {};
  const usagePeriod = usageData?.data?.period;

  const cancelMutation = useMutation({
    mutationFn: (subscriptionId: string) =>
      apiClient.delete<{ data?: { subscription?: SubscriptionRecord } }>(
        `/subscriptions/${subscriptionId}/cancel`
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['current-subscription'] });
      toast({ title: 'Subscription canceled', description: 'Your subscription has been canceled.' });
    },
    onError: (err) => {
      toast({ title: 'Cancel failed', description: handleApiError(err), variant: 'destructive' });
    },
  });

  // Handle Paystack callback on redirect
  useEffect(() => {
    const reference = searchParams.get('reference') || searchParams.get('trxref');
    searchParams.get('status');

    if (reference) {
      setVerifying(true);
      verifyPaystackReference(reference)
        .then((res) => {
          if (res.success) {
            setVerificationSuccess(
              `Payment verified successfully! Reference: ${reference}. Your subscription is now active.`
            );
            queryClient.invalidateQueries({ queryKey: ['current-subscription'] });
            queryClient.invalidateQueries({ queryKey: ['subscription-usage'] });
            toast({
              title: "Payment Successful",
              description: `Your ${res.data?.planId || 'subscription'} has been successfully activated.`,
            });
          } else {
            setVerificationError(
              res.error?.message || "Payment verification failed. Please contact support."
            );
            toast({
              title: "Verification Failed",
              description: res.error?.message || "Could not verify payment reference.",
              variant: "destructive",
            });
          }
        })
        .catch((err) => {
          setVerificationError(err.message || "Failed to verify payment reference.");
        })
        .finally(() => {
          setVerifying(false);
          const newParams = new URLSearchParams(searchParams);
          newParams.delete('reference');
          newParams.delete('trxref');
          newParams.delete('status');
          setSearchParams(newParams, { replace: true });
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams]);

  // Handle plan checkout
  const handleCheckout = async (plan: BillingPlan) => {
    const email = user?.email || prompt("Enter your billing email for Paystack receipt:") || "";
    if (!email || !email.includes("@")) {
      toast({
        title: "Valid Email Required",
        description: "Please provide a valid email address to proceed with Paystack checkout.",
        variant: "destructive",
      });
      return;
    }

    try {
      setCheckoutLoading(plan.id);
      await startPaystackCheckout({
        email,
        planId: plan.id,
        billingCycle: plan.interval === 'year' ? 'annual' : billingCycle,
        currency: plan.currency?.toUpperCase() || "USD",
        onSuccess: (ref) => {
          setVerificationSuccess(`Payment completed! Reference: ${ref}. Subscription activated.`);
          toast({
            title: "Payment Approved",
            description: `Paystack transaction ${ref} was successful.`,
          });
          setCheckoutLoading(null);
        },
        onCancel: () => {
          setCheckoutLoading(null);
          toast({
            title: "Checkout Cancelled",
            description: "Payment was not completed.",
          });
        },
      });
    } catch (err: any) {
      toast({
        title: "Checkout Error",
        description: err.message || "Failed to initiate Paystack checkout.",
        variant: "destructive",
      });
    } finally {
      setCheckoutLoading(null);
    }
  };

  const handleCancelSubscription = () => {
    if (!subscription) return;
    if (!window.confirm('Cancel your subscription? It will remain active until the end of the current billing period.')) return;
    cancelMutation.mutate(subscription.id);
  };

  const currentPlan = subscription?.plan ?? null;
  const periodEnd = subscription?.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
    : null;

  const meters = [
    {
      key: 'aiRequests',
      icon: Bot,
      label: 'AI Requests',
      current: usage.aiRequestsCount ?? 0,
      limit: limits.aiRequestsPerMonth,
    },
    {
      key: 'deployments',
      icon: Code,
      label: 'Deployments',
      current: usage.deploymentCount ?? 0,
      limit: limits.deploymentsPerMonth,
    },
    {
      key: 'securityScans',
      icon: Shield,
      label: 'Security Scans',
      current: usage.securityScansCount ?? 0,
      limit: limits.securityScansPerMonth,
    },
    {
      key: 'storage',
      icon: Zap,
      label: 'Storage',
      current: bytesToGb(usage.storageUsed),
      limit: typeof limits.storageGB === 'number' ? limits.storageGB : undefined,
      unit: 'GB',
      currentLabel: `${bytesToGb(usage.storageUsed).toLocaleString(undefined, { maximumFractionDigits: 2 })} GB`,
    },
  ];

  const renderMeter = (meter: (typeof meters)[number]) => {
    const unlimited = typeof meter.limit !== 'number' || meter.limit === -1;
    const pct = unlimited ? 0 : Math.min(100, (meter.current / (meter.limit as number)) * 100);
    const currentText =
      meter.key === 'storage'
        ? meter.currentLabel!
        : meter.current.toLocaleString();
    const limitText = unlimited ? 'Unlimited' : `${(meter.limit as number).toLocaleString()}${meter.unit ? ` ${meter.unit}` : ''}`;
    return (
      <div key={meter.key} className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <meter.icon className="w-4 h-4 text-white" />
            <span className="text-[10px] font-medium">{meter.label}</span>
          </div>
          <span className="text-[10px]">{currentText} / {limitText}</span>
        </div>
        {!unlimited && <Progress value={pct} className="h-2" />}
        <p className="text-[10px] text-muted-foreground">
          {unlimited ? 'No limit on this plan' : `${pct.toFixed(1)}% used`}
        </p>
        {!unlimited && pct > 80 && (
          <div className="flex items-center gap-2 text-zinc-300">
            <AlertTriangle className="w-4 h-4" />
            <span className="text-[10px]">Approaching limit - consider upgrading</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Verification Alert Banners */}
        {verifying && (
          <Alert className="border-blue-500/50 bg-white/5 text-white">
            <Loader2 className="w-4 h-4 animate-spin text-white" />
            <AlertTitle>Verifying Paystack Transaction</AlertTitle>
            <AlertDescription>
              Please wait while we confirm your payment reference and activate your subscription...
            </AlertDescription>
          </Alert>
        )}

        {verificationSuccess && (
          <Alert className="border-emerald-400/30 bg-emerald-500/10 text-emerald-400">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <AlertTitle>Subscription Active</AlertTitle>
            <AlertDescription>{verificationSuccess}</AlertDescription>
          </Alert>
        )}

        {verificationError && (
          <Alert className="border-zinc-600 bg-zinc-900/80 text-zinc-400">
            <AlertCircle className="w-4 h-4 text-zinc-400" />
            <AlertTitle>Payment Verification Error</AlertTitle>
            <AlertDescription>{verificationError}</AlertDescription>
          </Alert>
        )}

        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-white">Billing & Subscription</h2>
              <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">
                <Lock className="w-3 h-3 mr-1" /> Paystack Secured
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Manage your subscription, view usage, and upgrade your intelligence tier via Paystack
            </p>
          </div>
        </div>

        {/* Current Plan Overview */}
        <Card className="border-white/[0.16] bg-[#0a0a0a]">
          <CardContent className="p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="flex items-center gap-4">
                <div className="p-3 rounded-full bg-primary/10">
                  <Star className="w-8 h-8 text-primary" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xl font-mono font-semibold text-white">
                      {currentPlan ? `${currentPlan.name} Plan` : 'Free Tier'}
                    </h2>
                    <Badge className={subscription?.status === 'ACTIVE' || subscription?.status === 'TRIALING' ? 'bg-emerald-400/80' : 'bg-zinc-600'}>
                      {subscription ? subscription.status : 'No active subscription'}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {currentPlan
                      ? `${formatMoney(currentPlan.price, currentPlan.currency)}/${currentPlan.interval === 'year' ? 'year' : 'month'}${subscription?.cancelAtPeriodEnd ? ' • cancels at period end' : ''}`
                      : 'Default free-tier limits apply until you subscribe.'}
                    {periodEnd ? ` • Next billing: ${periodEnd}` : ''}
                  </p>
                </div>
              </div>
              {subscription && (
                <Button
                  variant="outline"
                  className="text-zinc-400 hover:text-zinc-400"
                  disabled={cancelMutation.isPending}
                  onClick={handleCancelSubscription}
                >
                  {cancelMutation.isPending ? 'Canceling…' : 'Cancel Subscription'}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Tabs */}
        <Tabs defaultValue="overview" className="space-y-6">
          <TabsList className="grid w-full grid-cols-5 lg:w-auto lg:inline-grid">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="plans">Plans</TabsTrigger>
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="payment">Payment</TabsTrigger>
          </TabsList>

          {/* Overview Tab */}
          <TabsContent value="overview" className="space-y-6">
            {/* Quick Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4">
                  <DollarSign className="w-8 h-8 text-emerald-400 mb-2" />
                  <p className="text-xl font-mono font-semibold text-white">
                    {currentPlan ? formatMoney(currentPlan.price, currentPlan.currency) : 'Free'}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {currentPlan ? `Per ${currentPlan.interval === 'year' ? 'year' : 'month'}` : 'Current tier'}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <Calendar className="w-8 h-8 text-white mb-2" />
                  <p className="text-xl font-mono font-semibold text-white">{periodEnd ? periodEnd.split(',')[0] : '—'}</p>
                  <p className="text-[10px] text-muted-foreground">Next billing</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <Receipt className="w-8 h-8 text-white mb-2" />
                  <p className="text-xl font-mono font-semibold text-white">{usagePeriod ?? '—'}</p>
                  <p className="text-[10px] text-muted-foreground">Usage period</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <TrendingUp className="w-8 h-8 text-emerald-400 mb-2" />
                  <p className="text-xl font-mono font-semibold text-white">
                    {typeof limits.aiRequestsPerMonth === 'number' && limits.aiRequestsPerMonth > 0
                      ? `${(((usage.aiRequestsCount ?? 0) / limits.aiRequestsPerMonth) * 100).toFixed(1)}%`
                      : '—'}
                  </p>
                  <p className="text-[10px] text-muted-foreground">AI request usage</p>
                </CardContent>
              </Card>
            </div>

            {/* Usage Summary */}
            <Card>
              <CardHeader>
                <CardTitle>Current Usage Summary</CardTitle>
                <CardDescription>
                  Your resource consumption{usagePeriod ? ` for ${usagePeriod}` : ' this billing period'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {meters.map(renderMeter)}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-emerald-400" />
                        <span className="text-[10px] font-medium">Team Members</span>
                      </div>
                      <span className="text-[10px]">
                        — / {typeof limits.teamMembers === 'number' && limits.teamMembers > 0 ? limits.teamMembers.toLocaleString() : 'Unlimited'}
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Seat count is not reported by the usage API; the plan limit is shown.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Usage Tab */}
          <TabsContent value="usage" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Detailed Usage Breakdown</CardTitle>
                <CardDescription>
                  Metrics reported by the usage API{usagePeriod ? ` for ${usagePeriod}` : ''}. Metrics the API does not track are not shown.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-8">
                {meters.map((meter) => {
                  const unlimited = typeof meter.limit !== 'number' || meter.limit === -1;
                  const pct = unlimited ? 0 : Math.min(100, (meter.current / (meter.limit as number)) * 100);
                  return (
                    <div key={meter.key} className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-muted rounded-lg">
                            <meter.icon className="w-5 h-5" />
                          </div>
                          <div>
                            <p className="font-medium">{meter.label}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {meter.key === 'storage'
                                ? `${meter.currentLabel} of ${meter.limit ?? 'Unlimited'} used`
                                : `${meter.current.toLocaleString()} of ${unlimited ? 'Unlimited' : (meter.limit as number).toLocaleString()} used`}
                            </p>
                          </div>
                        </div>
                        {!unlimited && (
                          <div className="text-right">
                            <p className="text-xl font-mono font-semibold text-white">{pct.toFixed(1)}%</p>
                            <p className="text-[10px] text-muted-foreground">
                              {Math.max(0, (meter.limit as number) - meter.current).toLocaleString()} remaining
                            </p>
                          </div>
                        )}
                      </div>
                      {!unlimited && <Progress value={pct} className="h-3" />}
                      {!unlimited && pct > 80 && (
                        <div className="flex items-center gap-2 text-zinc-300">
                          <AlertTriangle className="w-4 h-4" />
                          <span className="text-[10px]">Approaching limit - consider upgrading</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Plans Tab */}
          <TabsContent value="plans" className="space-y-6">
            <div className="flex flex-col items-center justify-center space-y-4 py-4 text-center">
              <h3 className="text-xl font-mono font-semibold text-white">Select Subscription Tier</h3>
              <p className="text-[10px] text-muted-foreground max-w-md">
                Plans and prices below are the live catalog served by the billing API. All
                subscriptions are processed securely via Paystack with instant activation.
              </p>
              {/* Billing Toggle */}
              <div className="flex items-center gap-3 text-[10px] font-mono">
                <span className={billingCycle === 'monthly' ? 'font-bold text-foreground' : 'text-muted-foreground'}>
                  Monthly Billing
                </span>
                <button
                  type="button"
                  onClick={() => setBillingCycle(billingCycle === 'monthly' ? 'annual' : 'monthly')}
                  className="w-12 h-6 rounded-full border border-white/[0.16] bg-muted p-0.5 relative transition-colors"
                >
                  <div
                    className={`size-4.5 rounded-full bg-primary transition-transform ${billingCycle === 'annual' ? 'translate-x-6' : 'translate-x-0'
                      }`}
                  />
                </button>
                <div className="flex items-center gap-1.5">
                  <span className={billingCycle === 'annual' ? 'font-bold text-foreground' : 'text-muted-foreground'}>
                    Annual Billing
                  </span>
                  <Badge className="bg-primary/20 text-primary hover:bg-primary/30 text-[10px]">
                    12× monthly
                  </Badge>
                </div>
              </div>
            </div>

            {plansLoading ? (
              <div className="flex justify-center py-10">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : plans.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <p className="font-medium">Plan catalog unavailable</p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    The subscription plan catalog could not be loaded. Please refresh or contact support.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-6 md:grid-cols-3">
                {plans.map((plan, index) => {
                  const isYearlyPlan = plan.interval === 'year';
                  const annualSelected = billingCycle === 'annual' || isYearlyPlan;
                  const periodLabel = isYearlyPlan || (annualSelected && plan.price > 0) ? 'year' : 'month';
                  const displayPrice =
                    plan.price === 0
                      ? 0
                      : isYearlyPlan
                        ? plan.price
                        : annualSelected
                          ? plan.price * 12
                          : plan.price;
                  const priceText = formatMoney(displayPrice, plan.currency);
                  const isCurrent = subscription?.planId === plan.id || subscription?.plan?.id === plan.id;
                  const isFree = plan.price === 0;
                  const isLoading = checkoutLoading === plan.id;
                  const features = formatPlanFeatures(plan.features || {});
                  const highlighted = index === Math.min(1, plans.length - 1) && !isFree;

                  return (
                    <Card
                      key={plan.id}
                      className={`relative flex flex-col justify-between ${highlighted ? 'border-primary shadow-lg ring-1 ring-primary/20' : ''
                        }`}
                    >
                      <CardHeader className="text-center pb-2">
                        <CardTitle className="text-[10px]">{plan.name}</CardTitle>
                        <CardDescription>{plan.description || ''}</CardDescription>
                      </CardHeader>
                      <CardContent className="text-center space-y-6 flex-1 flex flex-col justify-between">
                        <div className="space-y-1">
                          <div>
                            <span className="text-4xl font-bold">{priceText}</span>
                            <span className="text-muted-foreground">/{periodLabel}</span>
                          </div>
                          {annualSelected && plan.price > 0 && !isYearlyPlan && (
                            <p className="text-[11px] text-muted-foreground font-mono">
                              Billed annually ({formatMoney(plan.price * 12, plan.currency)}/yr)
                            </p>
                          )}
                          {isYearlyPlan && (
                            <p className="text-[11px] text-muted-foreground font-mono">
                              Billed annually
                            </p>
                          )}
                          {plan.trialPeriodDays ? (
                            <p className="text-[11px] text-emerald-400 font-mono">
                              {plan.trialPeriodDays}-day trial included
                            </p>
                          ) : null}
                        </div>

                        <ul className="space-y-2.5 text-left text-[10px] flex-1">
                          {features.map((feature, i) => (
                            <li key={i} className="flex items-center gap-2">
                              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>

                        <Button
                          variant={highlighted ? 'default' : 'outline'}
                          className="w-full mt-4"
                          disabled={isLoading || isCurrent || isFree}
                          onClick={() => handleCheckout(plan)}
                        >
                          {isLoading ? (
                            <>
                              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                              Connecting Paystack...
                            </>
                          ) : isCurrent ? (
                            'Current Plan'
                          ) : isFree ? (
                            'Included free tier'
                          ) : (
                            <>
                              <Sparkles className="w-4 h-4 mr-2" />
                              Pay with Paystack ({priceText})
                            </>
                          )}
                        </Button>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* Invoices Tab */}
          <TabsContent value="invoices" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Invoice History</CardTitle>
                <CardDescription>Download and view your past invoices</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                  <Receipt className="w-8 h-8 text-muted-foreground" />
                  <p className="font-medium">Invoice history is not available in-app</p>
                  <p className="text-[10px] text-muted-foreground max-w-md">
                    FeexSystems does not store or serve invoice documents. Payment receipts are
                    issued by Paystack to your billing email and can also be viewed in your
                    Paystack account dashboard.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Payment Tab */}
          <TabsContent value="payment" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Payment Methods</CardTitle>
                <CardDescription>Manage your payment methods</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                  <Lock className="w-8 h-8 text-muted-foreground" />
                  <p className="font-medium">Card details are handled by Paystack</p>
                  <p className="text-[10px] text-muted-foreground max-w-md">
                    FeexSystems never stores your card number. Paystack collects and vaults
                    payment credentials during checkout; you can manage saved payment methods
                    from your Paystack account.
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Billing Account */}
            <Card>
              <CardHeader>
                <CardTitle>Billing Account</CardTitle>
                <CardDescription>Account used for billing</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="p-4 border rounded-lg">
                  <p className="font-medium">{user?.email || 'No signed-in user'}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    This is the account email used for checkout receipts. A billing address is
                    collected by Paystack during payment when required.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
