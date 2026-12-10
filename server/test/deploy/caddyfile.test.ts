import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Config-level regression guard for the Caddy edge (partial coverage of
 * task 4.4 / REQ-SEC-072): the SSE-critical directives must remain present
 * so edge rate limiting + edge auth can't silently break chunked streams.
 * Live end-to-end SSE-through-Caddy verification remains an ops step
 * (requires the deployed edge — see deploy/caddy/README.md).
 */

const CADDYFILE = readFileSync(
  join(__dirname, '../../../deploy/caddy/Caddyfile'),
  'utf8'
);

describe('deploy/caddy/Caddyfile security config', () => {
  it('keeps SSE-safe flush_interval -1 on both API proxy blocks', () => {
    const apiBlock = CADDYFILE.match(/handle \/api\/\*[\s\S]*?\n\t\}/);
    const healthBlock = CADDYFILE.match(/handle \/health\*[\s\S]*?\n\t\}/);
    expect(apiBlock?.[0]).toContain('flush_interval -1');
    expect(healthBlock?.[0]).toContain('flush_interval -1');
  });

  it('injects the edge-auth shared secret on /api/* only', () => {
    const apiBlock = CADDYFILE.match(/handle \/api\/\*[\s\S]*?\n\t\}/)?.[0] ?? '';
    expect(apiBlock).toContain('header_up X-Feex-Edge-Auth {$EDGE_SHARED_SECRET');
    const healthBlock = CADDYFILE.match(/handle \/health\*[\s\S]*?\n\t\}/)?.[0] ?? '';
    expect(healthBlock).not.toContain('X-Feex-Edge-Auth');
  });

  it('defines rate_limit zones for omni-command and navigator keyed on remote_host', () => {
    expect(CADDYFILE).toContain('zone omni');
    expect(CADDYFILE).toContain('zone navigator');
    expect(CADDYFILE).toContain('/api/world-model/omni-command');
    expect(CADDYFILE).toContain('/api/world-model/navigator');
    expect(CADDYFILE).toContain('key    {remote_host}');
  });

  it('does not proxy GPU/Airflow upstreams at the edge', () => {
    expect(CADDYFILE).not.toMatch(/gpustack|sonik|farmplug/i);
    expect(CADDYFILE).not.toContain('8085');
  });
});
