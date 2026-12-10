import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * FaqSection — consolidated landing FAQ (P2 IA consolidation, Req 26).
 *
 * Re-homes the platform FAQ that lived in the retired `fx-capabilities`
 * cinematic scene (NoirCapabilitiesScene). Rendered as a native disclosure
 * list — keyboard-operable and screen-reader friendly without scripted
 * animation, and it inherits the landing's reduced-motion posture for free.
 */

const FAQS: { id: string; q: string; a: string }[] = [
  {
    id: "q1",
    q: "What is the FeexSystems World Model?",
    a: "A database-backed graph of the FeexSystems ecosystem — projects, repositories, artifacts and technologies as first-class entities with traceable evidence.",
  },
  {
    id: "q2",
    q: "How does the Evidence Ledger work?",
    a: "Every claim links to implementation evidence: GitHub repository, branch, commit SHA, file path and observation timestamp. Nothing is asserted without provenance.",
  },
  {
    id: "q3",
    q: "What can the AI Navigator answer?",
    a: "Grounded questions over the canonical graph — retrieval is evidence-first and provider-neutral, so answers cite the world model rather than inventing facts.",
  },
  {
    id: "q4",
    q: "What is Omni Command?",
    a: "An agent orchestration surface that runs commands against the living world model and streams its reasoning trace in real time.",
  },
  {
    id: "q5",
    q: "Which surfaces are public?",
    a: "The landing, projects, navigator, world, evidence and omni surfaces are accessible to guests. Dashboard and admin routes require authentication.",
  },
];

export function FaqSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <section
      id="faq"
      data-testid="landing-section-faq"
      aria-label="Frequently asked questions"
      className="relative w-full snap-start bg-[#0a0a0a] px-5 py-24 text-white sm:px-8 lg:px-12"
    >
      <div className="mx-auto w-full max-w-[1500px]">
        <p className="font-mono text-[10px] uppercase tracking-[.3em] text-white/50">
          FEEXSYSTEMS // FAQ
        </p>
        <h2 className="mt-3 text-[clamp(2rem,4.5vw,3.6rem)] font-semibold uppercase leading-none tracking-tight">
          Straight Answers
        </h2>
        <p className="mt-4 max-w-2xl font-mono text-sm leading-relaxed text-white/60">
          About the canonical model, the evidence ledger and the public
          surfaces.
        </p>

        <div className="mt-10 grid w-full grid-cols-1 gap-3 lg:grid-cols-2">
          {FAQS.map((faq) => {
            const open = openId === faq.id;
            return (
              <div
                key={faq.id}
                className={cn(
                  "rounded-xl border bg-white/[0.03] px-5 py-4 transition-colors",
                  open ? "border-white/40" : "border-white/10",
                )}
              >
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`${faq.id}-answer`}
                  onClick={() => setOpenId(open ? null : faq.id)}
                  className="flex w-full items-baseline justify-between gap-4 text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                >
                  <span className="font-mono text-[11px] uppercase tracking-widest text-white/85">
                    {faq.q}
                  </span>
                  <span
                    aria-hidden="true"
                    className="shrink-0 font-mono text-sm text-white/50"
                  >
                    {open ? "−" : "+"}
                  </span>
                </button>
                {open && (
                  <p
                    id={`${faq.id}-answer`}
                    className="mt-3 text-sm leading-relaxed text-white/60"
                  >
                    {faq.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
