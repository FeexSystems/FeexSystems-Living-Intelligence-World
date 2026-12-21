"""Spike: minimal claude_agent_sdk query() run.

Proves the SDK subprocess transport works on this machine and streams a
result. No MCP tools, no World Model calls — just 'hello, who are you'.
"""
import asyncio
import sys

from claude_agent_sdk import query, ClaudeAgentOptions, AssistantMessage, ResultMessage


async def main() -> int:
    opts = ClaudeAgentOptions(
        model="claude-sonnet-4-5",
        max_turns=3,
        permission_mode="dontAsk",
        tools=[],
        system_prompt=(
            "You are a terse test harness. Reply in one sentence. "
            "Do not use any tools."
        ),
        cwd=r"C:\Users\Ramos\FeexSystems-Living-Intelligence-World\workers\agent-runtime",
    )
    saw_result = False
    async for msg in query(prompt="Reply with exactly: SPIKE OK", options=opts):
        if isinstance(msg, AssistantMessage):
            for block in msg.content:
                if getattr(block, "type", None) == "text":
                    print(f"[assistant] {block.text}", flush=True)
        elif isinstance(msg, ResultMessage):
            saw_result = True
            print(f"[result] subtype={msg.subtype} cost={getattr(msg, 'total_cost_usd', '?')}", flush=True)
    print("SPIKE_DONE" if saw_result else "SPIKE_NO_RESULT", flush=True)
    return 0 if saw_result else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
