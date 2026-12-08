import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Unit tests for the World Model event bus (scale-resilience tasks 2.2/2.4).
 * Uses an injected fake ioredis connector — no real Redis required.
 */

import type Redis from 'ioredis';
import {
  WM_TELEMETRY_CHANNEL,
  omniChannel,
  isFanoutEnabled,
  getFanoutStatus,
  publishEvent,
  publishOmniFrame,
  subscribeTelemetry,
  subscribeOmni,
  setEventBusConnectorForTests,
  resetEventBusForTests,
  type WorldModelEventPayload,
} from '../world-model-event-bus';

class FakeRedis {
  published: Array<{ channel: string; message: string }> = [];
  subscribed = new Set<string>();
  handlers = new Map<string, (...args: unknown[]) => void>();
  failPublish = false;

  on(event: string, fn: (...args: unknown[]) => void) {
    this.handlers.set(event, fn);
    return this;
  }
  async publish(channel: string, message: string) {
    if (this.failPublish) throw new Error('redis down');
    this.published.push({ channel, message });
    return 1;
  }
  async subscribe(channel: string) {
    this.subscribed.add(channel);
    return 1;
  }
  async unsubscribe(channel: string) {
    this.subscribed.delete(channel);
    return 1;
  }
  disconnect() {}
  quit() { return Promise.resolve('OK'); }

  // test helper: simulate an incoming pub/sub message
  emitMessage(channel: string, message: string) {
    this.handlers.get('message')?.(channel, message);
  }
  emitReady() {
    this.handlers.get('ready')?.();
  }
}

const ORIGINAL_ENV = { ...process.env };
let instances: FakeRedis[] = [];

function connector(): Redis {
  const r = new FakeRedis();
  instances.push(r);
  return r as unknown as Redis;
}

const ROW: WorldModelEventPayload = {
  id: 'evt_1',
  project_id: 'github:FeexSystems/x',
  event_type: 'github_webhook',
  commit_sha: 'abc1234',
  payload: { action: 'push' },
  occurred_at: '2026-02-09T00:00:00.000Z',
};

describe('world-model-event-bus', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.REDIS_FANOUT = 'on';
    instances = [];
    setEventBusConnectorForTests(connector);
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEventBusForTests();
    setEventBusConnectorForTests(null);
    vi.restoreAllMocks();
  });

  it('is disabled by default (REDIS_FANOUT unset)', () => {
    delete process.env.REDIS_FANOUT;
    expect(isFanoutEnabled()).toBe(false);
    publishEvent(ROW); // no-op, must not throw
    const unsub = subscribeTelemetry(() => { throw new Error('must not be called'); });
    unsub();
    expect(instances).toHaveLength(0); // no subscriber connection created
  });

  it('publishEvent publishes the row JSON on wm:telemetry', () => {
    publishEvent(ROW);
    expect(instances.length).toBeGreaterThanOrEqual(1);
    const pub = instances[instances.length - 1]!;
    expect(pub.published).toHaveLength(1);
    expect(pub.published[0]!.channel).toBe(WM_TELEMETRY_CHANNEL);
    const sent = JSON.parse(pub.published[0]!.message) as WorldModelEventPayload;
    expect(sent.id).toBe('evt_1');
    expect(sent.event_type).toBe('github_webhook');
    expect(sent.occurred_at).toBe('2026-02-09T00:00:00.000Z');
  });

  it('accepts camelCase prisma-style rows too', () => {
    publishEvent({
      id: 'evt_2',
      projectId: 'p1',
      eventType: 'build_attestation',
      commitSha: 'deadbeef',
      payload: {},
      occurredAt: new Date('2026-01-01T00:00:00Z'),
    });
    const pub = instances[instances.length - 1]!;
    const sent = JSON.parse(pub.published[0]!.message) as WorldModelEventPayload;
    expect(sent.project_id).toBe('p1');
    expect(sent.event_type).toBe('build_attestation');
    expect(sent.commit_sha).toBe('deadbeef');
    expect(sent.occurred_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('delivers published telemetry rows to local subscribers', () => {
    const received: WorldModelEventPayload[] = [];
    subscribeTelemetry((row) => received.push(row));
    // The subscriber connection is the last created instance.
    const sub = instances[instances.length - 1]!;
    sub.subscribed.add(WM_TELEMETRY_CHANNEL); // simulate ioredis subscribe
    sub.emitMessage(WM_TELEMETRY_CHANNEL, JSON.stringify(ROW));
    expect(received).toHaveLength(1);
    expect(received[0]!.id).toBe('evt_1');
  });

  it('routes omni frames by request id and skips unknown channels', () => {
    const frames: Array<{ event: string; data: unknown }> = [];
    const otherFrames: Array<{ event: string; data: unknown }> = [];
    subscribeOmni('req-A', (f) => frames.push(f));
    subscribeOmni('req-B', (f) => otherFrames.push(f));
    const sub = instances[instances.length - 1]!;
    sub.emitMessage(omniChannel('req-A'), JSON.stringify({ event: 'trace', data: { step: 1 } }));
    sub.emitMessage(omniChannel('req-B'), JSON.stringify({ event: 'result', data: { ok: true } }));
    sub.emitMessage(omniChannel('req-C'), JSON.stringify({ event: 'trace', data: {} }));
    expect(frames).toEqual([{ event: 'trace', data: { step: 1 } }]);
    expect(otherFrames).toEqual([{ event: 'result', data: { ok: true } }]);
  });

  it('publishOmniFrame publishes on the request-scoped channel', () => {
    publishOmniFrame('req-9', 'trace', { step: 'x' });
    const pub = instances[instances.length - 1]!;
    expect(pub.published[0]!.channel).toBe('wm:omni:req-9');
    expect(JSON.parse(pub.published[0]!.message)).toEqual({
      event: 'trace',
      data: { step: 'x' },
    });
  });

  it('degrades to poll_only on publish failure without throwing', async () => {
    publishEvent(ROW); // creates publisher (instance 0)
    const p = instances[instances.length - 1]!;
    p.failPublish = true;
    publishEvent({ ...ROW, id: 'evt_2' });
    await new Promise((r) => setImmediate(r));
    expect(getFanoutStatus()).toBe('poll_only');
  });

  it('reports pubsub status when subscriber becomes ready', () => {
    subscribeTelemetry(() => undefined);
    const sub = instances[instances.length - 1]!;
    sub.emitReady();
    expect(getFanoutStatus()).toBe('pubsub');
  });
});
