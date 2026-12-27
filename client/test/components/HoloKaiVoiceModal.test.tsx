import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { HoloKaiVoiceModal } from "@/components/sovereign/HoloKaiVoiceModal";

// Mock sonikAudio
vi.mock("@/lib/sonikAudio", () => ({
  sonikAudio: {
    playCyberClick: vi.fn(),
    unlockAudio: vi.fn(),
    triggerHaptic: vi.fn(),
    isMuted: () => false,
  },
}));

describe("HoloKaiVoiceModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          explanation: "HoloKai analysis: FarmPlug agricultural telemetry is 100% nominal.",
          confidence: 0.98,
          suggestions: ["Explain Yurrheeler Med-Net", "Query KappaXchangefin"],
        },
      }),
    });
  });

  it("does not render when isOpen is false", () => {
    const { container } = render(
      <HoloKaiVoiceModal isOpen={false} onClose={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders Swiss Typographic header, waveform canvas, and HoloKai initial message when open", () => {
    render(<HoloKaiVoiceModal isOpen={true} onClose={vi.fn()} />);

    expect(screen.getByText(/HOLOKAI REASONING CORE/i)).toBeInTheDocument();
    expect(screen.getAllByText(/WORLD MODEL NAVIGATOR/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/HoloKai Uplink established/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Speak command or enter directive/i)).toBeInTheDocument();
  });

  it("submits text query to /api/world-model/navigator and displays response", async () => {
    render(<HoloKaiVoiceModal isOpen={true} onClose={vi.fn()} />);

    const input = screen.getByPlaceholderText(/Speak command or enter directive/i);
    const transmitButton = screen.getByRole("button", { name: /TRANSMIT/i });

    fireEvent.change(input, { target: { value: "Status of FarmPlug AI" } });
    fireEvent.click(transmitButton);

    expect(screen.getByText(/Status of FarmPlug AI/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/FarmPlug agricultural telemetry is 100% nominal/i)).toBeInTheDocument();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/world-model/navigator",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  it("unwraps the { success, data } navigator envelope before reading provenance", async () => {
    // The real endpoint returns { success: true, data: NavigatorResult }.
    // Reading fields off the envelope itself previously produced empty
    // results and mislabeled provenance.
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          explanation: "Grounded answer from envelope payload.",
          llm: { provider: "gemini", model: "gemini-2.5-pro", usedFallback: false },
          projects: [{ name: "FeexSystems" }],
          groundedEvidenceCount: 2,
          aiModel: "gemini-2.5-pro",
          suggestions: [],
        },
      }),
    });

    render(<HoloKaiVoiceModal isOpen={true} onClose={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Speak command or enter directive/i);
    fireEvent.change(input, { target: { value: "query the world model" } });
    fireEvent.click(screen.getByRole("button", { name: /TRANSMIT/i }));

    await waitFor(() => {
      expect(screen.getByText(/Grounded answer from envelope payload/i)).toBeInTheDocument();
    });
    // Must NOT degrade to the "no matching entities" fallback text.
    expect(screen.queryByText(/No matching World Model entities/i)).not.toBeInTheDocument();
    // Affirmative provenance → LIVE badge.
    expect(screen.getByText("LIVE")).toBeInTheDocument();
  });

  it("labels a successful response without an llm provenance block as UNAVAILABLE, not LIVE", async () => {
    // Conservative provenance: absence of the `llm` block is not evidence
    // of a live provider — it must not be overstated as LIVE.
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          explanation: "Answer with no provenance block.",
          projects: [],
          suggestions: [],
        },
      }),
    });

    render(<HoloKaiVoiceModal isOpen={true} onClose={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Speak command or enter directive/i);
    fireEvent.change(input, { target: { value: "status check" } });
    fireEvent.click(screen.getByRole("button", { name: /TRANSMIT/i }));

    await waitFor(() => {
      expect(screen.getByText(/Answer with no provenance block/i)).toBeInTheDocument();
    });
    expect(screen.getByText("UNAVAILABLE")).toBeInTheDocument();
    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
  });

  it("preserves FALLBACK labeling when the response explicitly reports fallback", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          explanation: "Fallback answer.",
          llm: { provider: "none", usedFallback: true },
          projects: [],
          suggestions: [],
        },
      }),
    });

    render(<HoloKaiVoiceModal isOpen={true} onClose={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Speak command or enter directive/i);
    fireEvent.change(input, { target: { value: "fallback check" } });
    fireEvent.click(screen.getByRole("button", { name: /TRANSMIT/i }));

    await waitFor(() => {
      expect(screen.getByText(/Fallback answer/i)).toBeInTheDocument();
    });
    expect(screen.getByText("FALLBACK")).toBeInTheDocument();
  });

  it("calls onClose when the close button is clicked", () => {
    const onClose = vi.fn();
    render(
      <HoloKaiVoiceModal isOpen={true} onClose={onClose} />
    );

    const closeBtn = screen.getByRole('button', { name: /close holokai voice console/i });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalled();
  });
});
