import { useCallback, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { OmniWorkspaceShell } from "@/components/omni/workspace/OmniWorkspaceShell";
import { WorkspaceHeader } from "@/components/omni/workspace/WorkspaceHeader";
import { useOmniWorkspaceStore } from "@/components/omni/workspace/workspaceStore";
import { OmniCommandBar } from "@/components/omni/OmniCommandBar";
import { useOmniStore } from "@/store/omniStore";
import { apiClient } from "@/lib/api-client";
import type { OmniCommandResponse, ReasoningStep } from "@shared/orchestration";
import { NoirAppShell } from "@/components/noir";

async function omniHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  // Omni-Command endpoints require auth (per-identity rate budget) — attach
  // the resolved Firebase ID token when the user is signed in.
  const token = await apiClient.getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function streamOmniCommand(
  query: string,
  context: Record<string, unknown>,
  onTrace: (s: ReasoningStep) => void
): Promise<OmniCommandResponse> {
  const headers = await omniHeaders();
  const res = await fetch("/api/world-model/omni-command/stream", {
    method: "POST",
    headers,
    body: JSON.stringify({ query, context }),
  });

  if (!res.ok || !res.body) {
    const fallback = await fetch("/api/world-model/omni-command", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers.Authorization ? { Authorization: headers.Authorization } : {}) },
      body: JSON.stringify({ query, context }),
    });
    const json = await fallback.json();
    if (!fallback.ok || !json.success) {
      const err = json.error;
      const msg = typeof err === "string" ? err : err?.message;
      throw new Error(msg || "Omni-Command failed");
    }
    return json.data as OmniCommandResponse;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: OmniCommandResponse | null = null;
  let currentEvent = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n");
    buffer = parts.pop() || "";

    for (const line of parts) {
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          const data = JSON.parse(raw);
          if (currentEvent === "trace") onTrace(data as ReasoningStep);
          else if (currentEvent === "result") finalResult = data as OmniCommandResponse;
          else if (currentEvent === "error") throw new Error(data.message || "Stream error");
        } catch (e) {
          if (e instanceof SyntaxError) continue;
          throw e;
        }
      }
    }
  }

  if (!finalResult) throw new Error("Stream ended without result");
  return finalResult;
}

export default function OmniCommandPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const bootstrapped = useRef(false);
  const kfcBootstrapped = useRef(false);

  const {
    isProcessing,
    setProcessing,
    payload,
    setPayload,
    liveTrace,
    appendTrace,
    clearTrace,
    context,
    setContext,
    setCommand,
    pushHistory,
  } = useOmniStore();

  const execute = useCallback(
    async (query: string) => {
      setProcessing(true);
      clearTrace();
      pushHistory(query);
      setSearchParams({ q: query }, { replace: true });

      try {
        const data = await streamOmniCommand(query, context as any, appendTrace);
        setPayload(data);
        if (data.context) {
          setContext({
            ...data.context,
            sessionId: context.sessionId || data.context.sessionId,
            lastQuery: query,
          });
        }
      } catch (err) {
        setPayload({
          version: "1.0",
          requestId: "client-error",
          intent: "ERROR",
          status: "error",
          confidence: 0,
          groundedEvidenceCount: 0,
          reasoning_trace: [],
          ui_directive: {
            component: "ErrorStage",
            props: {
              message: err instanceof Error ? err.message : "Request failed",
            },
          },
          context: {},
          suggestions: [
            "Show me the backend architecture",
            "Which projects use PostgreSQL?",
            "Run a health check on the platform",
          ],
          evidence_anchors: [],
          error: {
            code: "CLIENT_FETCH_ERROR",
            message: err instanceof Error ? err.message : "Unknown",
            recoverable: true,
          },
        });
      } finally {
        setProcessing(false);
      }
    },
    [
      context,
      setProcessing,
      setPayload,
      setContext,
      pushHistory,
      appendTrace,
      clearTrace,
      setSearchParams,
    ]
  );

  // Deep-link: /omni?q=...
  useEffect(() => {
    if (bootstrapped.current) return;
    const q = searchParams.get("q");
    if (q?.trim()) {
      bootstrapped.current = true;
      setCommand(q.trim());
      execute(q.trim());
    } else {
      bootstrapped.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep-link (Task 3.5): /omni?kfc=<prompt> routes straight to the KFC
  // Multi-Agent cockpit with the prompt pre-loaded as the pipeline brief.
  useEffect(() => {
    if (kfcBootstrapped.current) return;
    kfcBootstrapped.current = true;
    const kfcPrompt = searchParams.get("kfc");
    if (kfcPrompt?.trim()) {
      navigate(`/dashboard/ai-agents?tab=kfc&kfc=${encodeURIComponent(kfcPrompt.trim())}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const suggestions =
    payload?.suggestions?.length
      ? payload.suggestions
      : [
        "Show me the backend architecture",
        "Which projects use PostgreSQL?",
        "Run a health check on the platform",
        "Show evidence for the knowledge graph",
      ];

  const displayTrace =
    liveTrace.length > 0 ? liveTrace : payload?.reasoning_trace ?? [];

  const { branch, baseSha, executor, workspaceStatus, tasksError } = useOmniWorkspaceStore();

  return (
    <NoirAppShell
      surface="OMNI"
      fullHeight
      topbarCenter={<WorkspaceHeader inline />}
      statusTone={
        isProcessing
          ? "warn"
          : payload?.status === "error" || workspaceStatus === "failed" || Boolean(tasksError)
            ? "error"
            : workspaceStatus === "ready"
              ? "ok"
              : "idle"
      }
      statusLeft={
        isProcessing
          ? "Processing directive · FEEX OMNI"
          : tasksError
            ? `Workspace error · ${tasksError}`
            : workspaceStatus === "failed"
              ? "Workspace provisioning failed · FEEX OMNI"
              : "Ready · FEEX WORLD · Living Intelligence Platform"
      }
      statusRight={
        <>
          <span className="hidden sm:inline">{branch ?? "detached"}</span>
          {baseSha && <span className="hidden md:inline">@{baseSha.slice(0, 7)}</span>}
          <span className="uppercase">
            {executor === "e2b-sandbox" ? "E2B Sandbox" : "Read-only preview"}
          </span>
        </>
      }
    >
      <div className="flex-1 flex flex-col min-h-0 min-w-0">
        <OmniWorkspaceShell
          payload={payload}
          isProcessing={isProcessing}
          trace={displayTrace}
          hideHeader
        />
      </div>

      <OmniCommandBar variant="docked" onSubmit={execute} suggestions={suggestions} />
    </NoirAppShell>
  );
}
