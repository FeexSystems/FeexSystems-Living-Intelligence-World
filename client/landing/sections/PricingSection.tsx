import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PricingPlanFeatures {
  aiRequestsPerMonth?: number;
  deploymentsPerMonth?: number;
  securityScansPerMonth?: number;
  storageGB?: number;
  teamMembers?: number;
  support?: string;
  customDomains?: boolean;
  advancedAnalytics?: boolean;
  apiAccess?: boolean;
  webhooks?: boolean;
  sso?: boolean;
  customIntegrations?: boolean;
  onPremise?: boolean;
}

export interface PricingPlan {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  interval: string;
  trialPeriodDays: number | null;
  features: PricingPlanFeatures | null;
  sortOrder: number;
}

/**
 * Canonical seeded subscription catalog mirroring `prisma/seed.ts:138-246`.
 * Displayed when `/api/subscriptions/plans` is offline, empty, or unseeded.
 */
export const CANONICAL_PLANS: readonly PricingPlan[] = [
  {
    id: "plan_free",
    name: "Free",
    description: "Perfect for getting started with basic features",
    price: 0,
    currency: "usd",
    interval: "month",
    trialPeriodDays: null,
    features: {
      aiRequestsPerMonth: 10,
      deploymentsPerMonth: 2,
      securityScansPerMonth: 1,
      storageGB: 1,
      teamMembers: 1,
      support: "community",
      customDomains: false,
      advancedAnalytics: false,
    },
    sortOrder: 1,
  },
  {
    id: "plan_starter",
    name: "Starter",
    description: "Great for small teams and growing projects",
    price: 2900,
    currency: "usd",
    interval: "month",
    trialPeriodDays: 14,
    features: {
      aiRequestsPerMonth: 100,
      deploymentsPerMonth: 10,
      securityScansPerMonth: 5,
      storageGB: 10,
      teamMembers: 5,
      support: "email",
      customDomains: true,
      advancedAnalytics: false,
    },
    sortOrder: 2,
  },
  {
    id: "plan_professional",
    name: "Professional",
    description: "Perfect for professional teams and advanced workflows",
    price: 9900,
    currency: "usd",
    interval: "month",
    trialPeriodDays: 14,
    features: {
      aiRequestsPerMonth: 500,
      deploymentsPerMonth: 50,
      securityScansPerMonth: 25,
      storageGB: 100,
      teamMembers: 25,
      support: "priority",
      customDomains: true,
      advancedAnalytics: true,
      apiAccess: true,
      webhooks: true,
    },
    sortOrder: 3,
  },
  {
    id: "plan_enterprise",
    name: "Enterprise",
    description: "For large organizations with custom requirements",
    price: 29900,
    currency: "usd",
    interval: "month",
    trialPeriodDays: 30,
    features: {
      aiRequestsPerMonth: -1,
      deploymentsPerMonth: -1,
      securityScansPerMonth: -1,
      storageGB: 1000,
      teamMembers: -1,
      support: "dedicated",
      customDomains: true,
      advancedAnalytics: true,
      apiAccess: true,
      webhooks: true,
      sso: true,
      customIntegrations: true,
      onPremise: true,
    },
    sortOrder: 4,
  },
] as const;

function formatPrice(cents: number, currency: string): string {
  const code = (currency || "usd").toUpperCase();
  const amount = cents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `$${amount.toFixed(cents % 100 === 0 ? 0 : 2)}`;
  }
}

function formatQuota(
  value: number | undefined,
  singular: string,
  plural: string,
): string | null {
  if (typeof value !== "number") return null;
  if (value === -1) return `Unlimited ${plural}`;
  return `${value.toLocaleString("en-US")} ${value === 1 ? singular : plural}`;
}

function buildFeatureList(features: PricingPlanFeatures | null): string[] {
  if (!features) return [];
  const items: string[] = [];

  const quotas = [
    formatQuota(features.aiRequestsPerMonth, "AI request / mo", "AI requests / mo"),
    formatQuota(features.deploymentsPerMonth, "deployment / mo", "deployments / mo"),
    formatQuota(features.securityScansPerMonth, "security scan / mo", "security scans / mo"),
    formatQuota(features.storageGB, "GB storage", "GB storage"),
    formatQuota(features.teamMembers, "team member", "team members"),
  ];
  for (const q of quotas) {
    if (q) items.push(q);
  }

  if (features.support) {
    const label = features.support.charAt(0).toUpperCase() + features.support.slice(1);
    items.push(`${label} support`);
  }
  if (features.customDomains) items.push("Custom domains");
  if (features.advancedAnalytics) items.push("Advanced analytics");
  if (features.apiAccess) items.push("API access");
  if (features.webhooks) items.push("Webhooks");
  if (features.sso) items.push("Single sign-on (SSO)");
  if (features.customIntegrations) items.push("Custom integrations");
  if (features.onPremise) items.push("On-premise deployment");

  return items;
}

function ctaLabel(plan: PricingPlan): string {
  if (plan.price === 0) return "Start Free";
  if (plan.trialPeriodDays && plan.trialPeriodDays > 0) {
    return `Start ${plan.trialPeriodDays}-Day Trial`;
  }
  return "Get Started";
}

function isValidPlanArray(value: unknown): value is PricingPlan[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every(
    (item) =>
      item !== null &&
      typeof item === "object" &&
      typeof (item as PricingPlan).id === "string" &&
      typeof (item as PricingPlan).name === "string" &&
      typeof (item as PricingPlan).price === "number",
  );
}

export function PricingSection() {
  const [plans, setPlans] = useState<readonly PricingPlan[]>(CANONICAL_PLANS);
  const [source, setSource] = useState<"live" | "canonical">("canonical");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/subscriptions/plans", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const json: unknown = await res.json();
        const envelope =
          json && typeof json === "object"
            ? (json as { success?: boolean; data?: { plans?: unknown } })
            : null;
        if (envelope?.success === true && isValidPlanArray(envelope.data?.plans)) {
          const sorted = [...envelope.data.plans].sort(
            (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99),
          );
          setPlans(sorted);
          setSource("live");
        }
      })
      .catch(() => {
        // Keep canonical seeded fallback when offline or unseeded.
      });
    return () => controller.abort();
  }, []);

  return (
    <section
      id="pricing"
      data-testid="landing-section-pricing"
      aria-label="Subscription plans and pricing"
      className="relative w-full snap-start border-t border-white/10 bg-black px-5 py-24 text-white sm:px-8 lg:px-12 lg:pr-28"
    >
      <div className="mx-auto w-full max-w-[1500px]">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[.3em] text-white/50">
              FEEXSYSTEMS // PRICING
            </p>
            <h2 className="mt-3 text-[clamp(2rem,4.5vw,3.6rem)] font-semibold uppercase leading-none tracking-tight">
              Transparent Tiers
            </h2>
            <p className="mt-4 max-w-2xl font-mono text-sm leading-relaxed text-white/60">
              Monthly plans billed through Paystack — start free, scale as your
              engineering intelligence workspace grows.
            </p>
          </div>
          <span
            data-testid="pricing-catalog-source"
            className="inline-flex self-start rounded-full border border-white/20 bg-white/[0.04] px-3 py-1 font-mono text-[9px] uppercase tracking-[.22em] text-white/70"
          >
            {source === "live" ? "LIVE CATALOG" : "CANONICAL CATALOG"}
          </span>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => {
            const highlighted = plan.id === "plan_professional";
            const featureList = buildFeatureList(plan.features);
            return (
              <article
                key={plan.id}
                data-testid={`pricing-card-${plan.id}`}
                className={cn(
                  "flex flex-col rounded-2xl border p-6 backdrop-blur-xl transition-colors",
                  highlighted
                    ? "border-white/50 bg-white/[0.06]"
                    : "border-white/15 bg-black/60 hover:border-white/35",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-sm font-semibold uppercase tracking-[.18em] text-white">
                    {plan.name}
                  </h3>
                  {highlighted && (
                    <span className="rounded-full border border-white/40 bg-white/10 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-[.18em] text-white">
                      Recommended
                    </span>
                  )}
                </div>

                {plan.description && (
                  <p className="mt-2 min-h-[2.5rem] text-xs leading-relaxed text-white/60">
                    {plan.description}
                  </p>
                )}

                <div className="mt-6 flex items-baseline gap-1.5 border-y border-white/10 py-5 font-mono">
                  <span className="text-4xl font-semibold tracking-tight text-white">
                    {formatPrice(plan.price, plan.currency)}
                  </span>
                  <span className="text-[11px] uppercase tracking-widest text-white/55">
                    / {plan.interval || "month"}
                  </span>
                </div>

                <ul className="mt-6 flex-1 space-y-2.5">
                  {featureList.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-xs leading-snug text-white/80"
                    >
                      <Check
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/70"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <Link
                  to={`/register?plan=${encodeURIComponent(plan.id)}`}
                  className={cn(
                    "mt-8 inline-flex h-10 w-full items-center justify-center gap-2 border px-4 font-mono text-[10px] font-semibold uppercase tracking-widest transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white",
                    highlighted
                      ? "border-white bg-white text-black hover:bg-white/90"
                      : "border-white/30 bg-white/[0.04] text-white hover:border-white/65 hover:bg-white/10",
                  )}
                >
                  {ctaLabel(plan)}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </article>
            );
          })}
        </div>

        <p className="mt-8 font-mono text-[10px] uppercase leading-relaxed tracking-[.18em] text-white/55">
          Backed by Paystack billing · Existing workspace?{" "}
          <Link
            to="/dashboard/billing"
            className="text-white underline underline-offset-4 hover:text-white/80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
          >
            Manage subscription in Billing →
          </Link>
        </p>
      </div>
    </section>
  );
}
