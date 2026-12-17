import { describe, expect, it, beforeEach } from "vitest";
import {
  conversationContextHint,
  getConversationSession,
  getConversationSessionVersion,
  recordConversationTurn,
  resetConversationSession,
  setConversationContext,
  subscribeConversationSession,
} from "./lab-conversation-session";

beforeEach(() => resetConversationSession());

describe("lab-conversation-session", () => {
  it("lazily opens a session on first turn and bumps version", () => {
    const v0 = getConversationSessionVersion();
    const s = recordConversationTurn(
      { role: "user", text: "hello", zoneId: "command-centre" },
      1000,
    );
    expect(s.sessionId).toBeTruthy();
    expect(s.startedAt).toBe(1000);
    expect(s.turns).toHaveLength(1);
    expect(s.lastZoneId).toBe("command-centre");
    expect(getConversationSession()).toBe(s);
    expect(getConversationSessionVersion()).toBe(v0 + 1);
  });

  it("accumulates turns and tracks last zone across zone changes", () => {
    recordConversationTurn({ role: "user", text: "q1", zoneId: "ai-research" }, 1);
    recordConversationTurn({ role: "sorl", text: "a1", zoneId: "ai-research" }, 2);
    // Actor moves zones — a zone-less turn keeps lastZoneId.
    recordConversationTurn({ role: "user", text: "q2", zoneId: null }, 3);
    const s = getConversationSession()!;
    expect(s.turns).toHaveLength(3);
    expect(s.lastZoneId).toBe("ai-research");
  });

  it("bounds the turn log at 20 entries", () => {
    for (let i = 0; i < 25; i++) {
      recordConversationTurn({ role: "user", text: `t${i}`, zoneId: null }, i);
    }
    const s = getConversationSession()!;
    expect(s.turns).toHaveLength(20);
    expect(s.turns[0].text).toBe("t5");
    expect(s.turns[19].text).toBe("t24");
  });

  it("setConversationContext updates zone/topic without a turn", () => {
    setConversationContext({ zoneId: "bio-research", topic: "cultures" });
    const s = getConversationSession()!;
    expect(s.turns).toHaveLength(0);
    expect(s.lastZoneId).toBe("bio-research");
    expect(s.lastTopic).toBe("cultures");
    const hint = conversationContextHint();
    expect(hint).toEqual({
      lastZoneId: "bio-research",
      lastTopic: "cultures",
      turnCount: 0,
    });
  });

  it("hint is null before any activity and reflects turn count after", () => {
    expect(conversationContextHint()).toBeNull();
    recordConversationTurn({ role: "user", text: "hi", zoneId: null }, 1);
    recordConversationTurn({ role: "sorl", text: "hello", zoneId: null }, 2);
    expect(conversationContextHint()?.turnCount).toBe(2);
  });

  it("notifies subscribers and supports unsubscribe", () => {
    let calls = 0;
    const unsub = subscribeConversationSession(() => {
      calls += 1;
    });
    recordConversationTurn({ role: "user", text: "x", zoneId: null }, 1);
    setConversationContext({ topic: "t" });
    expect(calls).toBe(2);
    unsub();
    recordConversationTurn({ role: "user", text: "y", zoneId: null }, 2);
    expect(calls).toBe(2);
  });
});
