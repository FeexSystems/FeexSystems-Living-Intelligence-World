import { FormEvent, useCallback } from "react";
import { Terminal, ArrowRight, Loader2, Mic, MicOff } from "lucide-react";
import { useOmniStore } from "@/store/omniStore";
import { ContextChips } from "./ContextChips";
import { useSpeechNavigation } from "@/hooks/useSpeechNavigation";

interface OmniCommandBarProps {
  onSubmit: (query: string) => void;
  suggestions?: string[];
  variant?: "floating" | "docked";
}

export function OmniCommandBar({
  onSubmit,
  suggestions = [],
  variant = "floating",
}: OmniCommandBarProps) {
  const { command, setCommand, isProcessing } = useOmniStore();

  const handleFinalVoice = useCallback(
    (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || isProcessing) return;
      setCommand(cleaned);
      onSubmit(cleaned);
    },
    [isProcessing, onSubmit, setCommand]
  );

  const handleInterimVoice = useCallback(
    (text: string) => {
      setCommand(text);
    },
    [setCommand]
  );

  const { supported, status, isListening, errorMessage, toggle } = useSpeechNavigation({
    lang: "en-US",
    autoSubmit: true,
    onFinalTranscript: handleFinalVoice,
    onInterimTranscript: handleInterimVoice,
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!command.trim() || isProcessing) return;
    onSubmit(command.trim());
  };

  const micDisabled = isProcessing || status === "unsupported" || status === "denied";
  const isDocked = variant === "docked";

  return (
    <div
      className={
        isDocked
          ? "shrink-0 w-full border-t border-white/[0.08] bg-[#080808] px-3 py-2 font-mono"
          : "absolute bottom-6 left-1/2 -translate-x-1/2 w-full max-w-3xl px-4 z-30 font-mono"
      }
    >
      <form
        onSubmit={handleSubmit}
        className={
          isDocked
            ? `relative flex items-center bg-[#111111] border rounded-[6px] transition-colors ${
                isProcessing
                  ? "border-white/40"
                  : isListening
                    ? "border-rose-500/60"
                    : "border-white/[0.14] focus-within:border-white/35"
              }`
            : `relative bg-[#121212]/95 backdrop-blur-xl border flex items-center shadow-2xl rounded-[20px] transition-all duration-300 ${
                isProcessing
                  ? "border-white/40"
                  : isListening
                    ? "border-rose-500/60 shadow-rose-500/20"
                    : "border-white/15 hover:border-white/30"
              }`
        }
      >
        <div className={isDocked ? "pl-3 flex items-center gap-2 shrink-0 text-white/60" : "pl-5 text-white/60"}>
          {isProcessing ? (
            <Loader2 size={isDocked ? 14 : 18} className="animate-spin text-white" />
          ) : (
            <Terminal size={isDocked ? 14 : 18} className="text-white/80" />
          )}
          {isDocked && (
            <span className="hidden sm:inline text-[10px] uppercase tracking-[0.16em] text-white/50">
              Omni Command
            </span>
          )}
        </div>

        <input
          id="omni-command-input"
          name="omniCommand"
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          disabled={isProcessing}
          aria-label="Omni Stage directive input"
          placeholder={
            isListening
              ? "Listening… speak your command"
              : "Ask Omni to inspect, build, debug or refactor this project…"
          }
          className={
            isDocked
              ? "w-full bg-transparent border-none outline-hidden text-white placeholder-white/40 px-3 py-2.5 text-xs sm:text-sm font-mono disabled:opacity-50"
              : "w-full bg-transparent border-none outline-hidden text-white placeholder-white/40 px-4 py-4 text-sm sm:text-base font-mono disabled:opacity-50"
          }
          autoFocus
        />

        <div className={isDocked ? "pr-1.5 flex items-center gap-1.5 shrink-0" : "pr-3 flex items-center gap-1.5"}>
          {/* Voice */}
          <button
            type="button"
            onClick={toggle}
            disabled={micDisabled}
            title={
              status === "unsupported"
                ? "Voice not supported in this browser"
                : status === "denied"
                  ? "Microphone permission denied"
                  : isListening
                    ? "Stop listening"
                    : "Voice command"
            }
            aria-label={isListening ? "Stop voice input" : "Start voice input"}
            className={`p-1.5 rounded-[5px] transition-colors disabled:opacity-40 ${
              isListening
                ? "bg-rose-500/20 text-rose-400 animate-pulse"
                : "text-white/55 hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            {isListening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>

          {!isDocked && (
            <span className="hidden sm:inline-block text-[10px] font-mono tracking-widest text-white/50 uppercase bg-white/5 border border-white/10 px-2 py-0.5 rounded-[6px]">
              OMNI // CMD
            </span>
          )}

          <button
            type="submit"
            disabled={isProcessing || !command.trim()}
            className={
              isDocked
                ? "rounded-[4px] bg-white text-black font-semibold hover:bg-white/90 disabled:opacity-30 px-3 py-1.5 text-[11px] transition-colors flex items-center gap-1"
                : "rounded-[10px] bg-white text-black font-semibold hover:bg-white/90 disabled:opacity-30 p-2 sm:px-3 text-xs transition-colors flex items-center gap-1"
            }
          >
            <span className="hidden sm:inline">Execute</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </form>

      {/* Voice status line */}
      {(isListening || errorMessage || (!supported && status === "unsupported" && !isDocked)) && (
        <div className={isDocked ? "flex items-center mt-1.5" : "flex justify-center mt-2"}>
          {isListening && (
            <span className="text-[10px] font-mono text-rose-400/90 tracking-wide">
              ● Listening — click mic to stop, or pause to auto-submit
            </span>
          )}
          {!isListening && errorMessage && (
            <span className="text-[10px] font-mono text-amber-400/90">{errorMessage}</span>
          )}
          {status === "unsupported" && !isDocked && (
            <span className="text-[11px] font-mono text-zinc-600">
              Voice navigation requires Chrome, Edge, or Safari
            </span>
          )}
        </div>
      )}

      {isDocked ? (
        <div className="mt-1.5 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ContextChips />
          {suggestions.slice(0, 4).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setCommand(s);
                onSubmit(s);
              }}
              className="shrink-0 text-[10px] font-mono px-2.5 py-0.5 rounded-[4px] bg-[#111111] border border-white/[0.08] text-white/55 hover:text-white hover:border-white/25 transition-colors whitespace-nowrap"
            >
              {s}
            </button>
          ))}
        </div>
      ) : (
        <>
          <ContextChips />

          {suggestions.length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5 mt-2.5">
              {suggestions.slice(0, 5).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setCommand(s);
                    onSubmit(s);
                  }}
                  className="text-[11px] font-mono px-3 py-1 rounded-[10px] bg-[#121212] border border-white/10 text-white/60 hover:text-white hover:border-white/30 transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
