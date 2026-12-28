#!/usr/bin/env bash
# Stage 3 helper — bootstrap a minimal Home Assistant for the voice pipeline.
# Verified against research/home-assistant-core.md §Minimal runnable recipe.
set -euo pipefail

HA_DIR="${HA_DIR:-$HOME/.homeassistant}"
HA_PORT="${HA_PORT:-8123}"

echo "== checking homeassistant install =="
python3 -c "import homeassistant; print('HA', homeassistant.__version__)" \
  || { echo "install first: pip install homeassistant  (needs Python 3.14)"; exit 1; }

mkdir -p "$HA_DIR"

# 1. Seed configuration.yaml if absent (assist_pipeline needs no YAML beyond debug dir).
if [ ! -f "$HA_DIR/configuration.yaml" ]; then
  cat > "$HA_DIR/configuration.yaml" <<'EOF'
# Minimal HA config for the agent-stack voice pipeline.
# Wyoming STT/TTS entries are added via the UI or config flow API:
#   handler=wyoming, host=<satellite>, port=<port>
frontend:
http:
  server_host: 127.0.0.1
EOF
  echo "wrote $HA_DIR/configuration.yaml"
fi

echo "== config check =="
python3 -m homeassistant --script check_config -c "$HA_DIR"

echo "== next steps =="
cat <<EOF
1. Start HA:        python3 -m homeassistant -c "$HA_DIR"
2. Create a long-lived token: Profile -> Security -> Long-lived tokens
   (or use the onboarding flow on first boot).
3. Add Wyoming services (UI: Settings -> Devices -> Add -> Wyoming):
     STT:  host=127.0.0.1 port=10300   (wyoming-faster-whisper)
     TTS:  host=127.0.0.1 port=10200   (wyoming-piper)
4. Settings -> Voice assistants -> create pipeline binding the entities.
5. Text-only test (no token needed for localhost? use token anyway):
     curl -X POST http://localhost:$HA_PORT/api/conversation/process \\
       -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \\
       -d '{"text":"what time is it"}'
EOF
