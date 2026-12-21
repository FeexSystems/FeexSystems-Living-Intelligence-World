/**
 * Bushfeexer knowledge — shared between the chat widget (client/components/
 * Bushfeexer.tsx) and the embodied lab avatar (SorlConversationDock).
 *
 * The avatar IS Bushfeexer: same persona, same grounded Navigator backend,
 * same heuristic fallback knowledge when the uplink is unavailable.
 */

export const BUSHFEEXER_NAME = "Bushfeexer";

/**
 * Persona line forwarded to the Navigator as scene context so grounded
 * answers come back in-character. Kept under the server's 160-char
 * scene-context value cap (sanitizeSceneContext).
 */
export const BUSHFEEXER_PERSONA =
  "You are Bushfeexer, FeexSystems' Living Intelligence Director — evidence-grounded, concise, warm.";

/* ─── Heuristic fallback (no-server / graceful degrade) ─── */
export function heuristicResponse(query: string): { text: string; suggestions: string[] } {
  const q = query.toLowerCase();

  if (q.match(/hello|hi|hey|greetings|start/)) {
    return {
      text: "👋 Hi! I'm **Bushfeexer**, your FeexSystems Living Intelligence Director.\n\nI can help you explore the World Model, explain system architecture, write or review code, inspect live repository evidence, or navigate our 3D Galaxy. What are you working on today?",
      suggestions: ["Tell me about FeexSystems", "Show me the projects in the World Model", "Write a code example", "Explain the 3D Galaxy"],
    };
  }

  if (q.match(/who are you|what is bushfeexer|what can you do/)) {
    return {
      text: "🤖 I am **Bushfeexer**, the autonomous Living Intelligence Director of **FEEXSYSTEMS**.\n\nI combine deep-reasoning AI with our canonical World Model—a real-time, evidence-backed knowledge graph of our GitHub ecosystem, repositories, commits, and dependencies. I can write production code, answer technical questions, and ground claims in verifiable evidence.",
      suggestions: ["What is the World Model?", "Show me projects", "How does Evidence Fabric work?", "Compare subscription plans"],
    };
  }

  if (q.match(/code|function|typescript|react|python|algorithm|sql|rust|go|debug|write/)) {
    return {
      text: "💻 **Engineering & Code Reasoning**:\n\n```typescript\n// Example: Type-Safe Async Ingestion in FeexSystems\nexport async function ingestEntity<T extends { id: string }>(\n  entity: T,\n  evidenceSha: string\n): Promise<{ success: boolean; recordedAt: string }> {\n  console.log(`Ingesting entity ${entity.id} anchored to SHA: ${evidenceSha}`);\n  return { success: true, recordedAt: new Date().toISOString() };\n}\n```\n\nAsk me for any specific function, algorithm, or component in TypeScript, Python, React, Go, Rust, or SQL, and I'll generate the complete, tested implementation.",
      suggestions: ["Write an LRU Cache in TypeScript", "Explain React Server Components", "Show database schema patterns", "How do we write unit tests with Vitest?"],
    };
  }

  if (q.match(/feex|world model|ecosystem|galaxy|spatial/)) {
    return {
      text: "🌐 **FEEXSYSTEMS World Model & 3D Spatial Galaxy**:\n\n- **Canonical Graph**: Authoritative mapping of repositories (`FEEXSYSTEMS-Persona-Digital-Portfolio`, `yurrheeler-med-advisor`), dependencies, and artifacts.\n- **Evidence Fabric**: Cryptographic commit SHAs proving every claimed architectural capability.\n- **Spatial Galaxy (`/world`)**: Three.js WebGL scene visualizing domains and system relationships.\n- **Omni-Command (`/omni`)**: Multi-agent directive orchestration.",
      suggestions: ["Open 3D Galaxy at /world", "View Projects at /projects", "Explore Evidence Fabric", "See pricing tiers"],
    };
  }

  if (q.match(/tech|docker|kubernetes|cloud|aws|gcp|database|prisma|redis|vector/)) {
    return {
      text: "⚡ **Technology Stack & Architecture**:\n\n- **Core Runtime**: React 18, React Router 7, Vite, Express 5, Node 24\n- **Data Architecture**: PostgreSQL 15 + pgvector, Prisma ORM, Redis (ioredis) + Bull queue\n- **Intelligence**: Google Gemini Interactions API (gemini-3.7-flash) with deep thinking & multi-provider routing\n- **Security**: SOC 2 Type II, ISO 27001 ready, HMAC SHA-256 webhook signatures, JWT sessions",
      suggestions: ["Explain pgvector semantic search", "How does Redis Bull queue work?", "Explain Gemini Interactions API", "Tell me about Paystack billing"],
    };
  }

  if (q.match(/pric|cost|plan|subscri|\$/)) {
    return {
      text: "💳 **FeexSystems Subscription Tiers** (Backed by Paystack):\n\n- **Starter ($29/mo)**: Individual developers, 10 World Model projects, basic AI queries.\n- **Professional ($99/mo)**: Scaling engineering teams, unlimited project nodes, priority AI reasoning, evidence exports.\n- **Enterprise ($299/mo)**: Dedicated infrastructure, SOC 2 compliance, custom AI director agent, 24/7 SLA.",
      suggestions: ["Upgrade to Professional", "Explore Starter features", "Enterprise deployment", "Contact sales"],
    };
  }

  return {
    text: "💡 **FEEXSYSTEMS Living Intelligence**:\n\nI can answer questions on code, architecture, FeexSystems, and technology. What would you like to explore?",
    suggestions: ["Explore World Model", "Write a TypeScript function", "Explain cloud architecture", "View pricing plans"],
  };
}
