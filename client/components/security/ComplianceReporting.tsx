import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ShieldAlert } from 'lucide-react';

/**
 * Compliance Reporting — explicit unavailable state (F02).
 *
 * There is no stored compliance-assessment record or GET endpoint backing
 * this view (`POST /api/security/compliance-report` generates a one-off
 * heuristic report on demand; it is not a persisted assessment). Rather than
 * render fabricated framework scores, this panel states the gap plainly.
 */
export function ComplianceReporting() {
  return (
    <Card className="border-dashed">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-400" />
          Compliance assessments unavailable
        </CardTitle>
        <CardDescription>
          No stored compliance reports exist for this workspace.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-muted-foreground">
        <p>
          Compliance scoring requires completed compliance scans or stored
          assessment records. None are on record, so no framework scores are
          shown — an absent assessment is not a passing one.
        </p>
        <p>
          Vulnerability findings from completed scans remain available under
          the <strong>Vulnerabilities</strong> and <strong>Scans</strong> tabs.
        </p>
      </CardContent>
    </Card>
  );
}
