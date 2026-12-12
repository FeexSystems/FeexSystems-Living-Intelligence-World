import "react";
import type { EvidencePanelProps } from "@shared/orchestration";
import { ShieldCheck, FileSearch, ExternalLink } from "lucide-react";
import DOMPurify from "dompurify";

// Sanitise HTML injected via dangerouslySetInnerHTML to prevent XSS.
function sanitizeHtml(str: string) {
  return DOMPurify.sanitize(str, { ADD_URI_SAFE_ATTR: ["href"] });
}

function renderMarkdown(content: string) {
  return content
    .replace(/^### (.*$)/gim, "<h3 class='text-sm font-bold text-white mt-4 mb-2 tracking-wide uppercase'>$1</h3>")
    .replace(/^## (.*$)/gim, "<h2 class='text-base font-bold text-white mt-5 mb-2 tracking-tight'>$1</h2>")
    .replace(/^# (.*$)/gim, "<h1 class='text-lg font-bold text-white mt-2 mb-3 tracking-tight'>$1</h1>")
    .replace(/\*\*(.*?)\*\*/gim, "<strong class='text-white font-semibold'>$1</strong>")
    .replace(/`(.*?)`/gim, "<code class='px-1.5 py-0.5 rounded-[6px] bg-white/10 text-white text-xs font-mono border border-white/10'>$1</code>")
    .replace(/^- (.*$)/gim, "<li class='ml-4 list-disc text-white/70'>$1</li>")
    .replace(/\n/g, "<br/>");
}

/**
 * EvidencePanel — distinct provenance surface for evidence-backed answers.
 * Unlike MarkdownViewer this leads with the Evidence Fabric ledger: every
 * anchor exposes its type, label, commit SHA and source URL so claims stay
 * traceable to canonical records.
 */
export function EvidencePanel(props: EvidencePanelProps) {
  const { title, content, evidence_anchors = [] } = props;

  return (
    <div className="w-full h-full overflow-y-auto p-6 md:p-12 font-mono selection:bg-white selection:text-black">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6 sm:p-10 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 pb-4 mb-6">
            <div className="flex items-center gap-2 text-xs text-white/50 uppercase tracking-wider">
              <FileSearch className="size-3.5 text-white" />
              <span>// EVIDENCE FABRIC PROVENANCE</span>
            </div>
            <span className="text-[10px] rounded-[10px] border border-white/10 bg-white/5 px-2.5 py-0.5 text-white/70">
              {evidence_anchors.length} ANCHOR{evidence_anchors.length === 1 ? "" : "S"}
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-white mb-6 tracking-tight">{title}</h1>
          <div
            className="text-white/70 text-xs sm:text-sm leading-relaxed space-y-2 font-mono"
            dangerouslySetInnerHTML={{ __html: sanitizeHtml(renderMarkdown(content)) }}
          />
        </div>

        {evidence_anchors.length > 0 && (
          <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6 sm:p-8 shadow-2xl">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-white/50 mb-4">
              <ShieldCheck className="size-3 text-white" />
              <span>Evidence Ledger — traceable anchors</span>
            </div>
            <ul className="space-y-2">
              {evidence_anchors.map((a) => (
                <li
                  key={`${a.type}:${a.id}`}
                  className="flex items-center justify-between gap-3 rounded-[12px] border border-white/10 bg-black/40 px-4 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="size-1.5 rounded-full bg-white shrink-0" />
                    <span className="text-[10px] uppercase tracking-wider text-white/50 w-20 shrink-0">
                      {a.type}
                    </span>
                    <span className="text-xs text-white/85 truncate">{a.label}</span>
                    {a.sha ? (
                      <code className="text-[10px] text-white/50 font-mono shrink-0">
                        @{a.sha.slice(0, 8)}
                      </code>
                    ) : null}
                  </div>
                  {a.url ? (
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-white/50 hover:text-white transition-colors shrink-0"
                      aria-label={`Open source for ${a.label}`}
                    >
                      <ExternalLink size={13} />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
