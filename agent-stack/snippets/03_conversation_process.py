"""Stage 3 snippet — Home Assistant conversation/process (text-only brain).

The zero-audio shortcut into HA's intent engine: sentence triggers ->
local intents -> conversation agent (incl. LLM agents like
openai_conversation). No STT/TTS needed — pair output text with stage 4.

Verified against .agent-mining/home-assistant-core
(homeassistant/components/conversation/http.py:240-273).

Prereq: `pip install homeassistant` (heavy) OR any HA instance reachable
at $HA_URL with a long-lived access token ($HA_TOKEN).
"""
import json
import os
import urllib.request

HA_URL = os.environ.get("HA_URL", "http://localhost:8123").rstrip("/")
HA_TOKEN = os.environ.get("HA_TOKEN", "")


def conversation_process(text: str, conversation_id: str | None = None) -> dict:
    """POST /api/conversation/process — one intent turn.

    Returns the ConversationResult dict: response.speech.plain holds the
    reply text; response.data.success/failed list executed actions.
    """
    payload = {"text": text}
    if conversation_id:
        payload["conversation_id"] = conversation_id
    req = urllib.request.Request(
        f"{HA_URL}/api/conversation/process",
        data=json.dumps(payload).encode(),
        headers={
            "Authorization": f"Bearer {HA_TOKEN}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())


def reply_text(result: dict) -> str:
    """Extract spoken reply from a ConversationResult."""
    speech = result.get("response", {}).get("speech", {})
    return speech.get("plain") or ""


if __name__ == "__main__":
    import sys
    r = conversation_process(" ".join(sys.argv[1:]) or "status")
    print(reply_text(r))
