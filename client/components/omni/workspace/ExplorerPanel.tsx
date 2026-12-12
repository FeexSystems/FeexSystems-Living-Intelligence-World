import { useMemo, useState } from "react";
import { ChevronRight, ChevronDown, FileCode2, Folder, FolderOpen, Search, GitBranch, FileWarning } from "lucide-react";
import {
  SIMULATED_FILE_TREE,
  type WorkspaceFileNode,
} from "./mockWorkspace";
import { useOmniWorkspaceStore, isBufferDirty } from "./workspaceStore";

function filterTree(nodes: WorkspaceFileNode[], q: string): WorkspaceFileNode[] {
  if (!q) return nodes;
  const needle = q.toLowerCase();
  return nodes
    .map((n) => {
      if (n.kind === "file") {
        return n.path.toLowerCase().includes(needle) ? n : null;
      }
      const children = filterTree(n.children ?? [], q);
      if (children.length > 0 || n.path.toLowerCase().includes(needle)) {
        return { ...n, children };
      }
      return null;
    })
    .filter((n): n is WorkspaceFileNode => n !== null);
}

function TreeNode({ node, depth }: { node: WorkspaceFileNode; depth: number }) {
  const { expandedDirs, toggleDir, openFile, openTabs, buffers } = useOmniWorkspaceStore();
  const expanded = !!expandedDirs[node.path];
  const dirty = node.kind === "file" && isBufferDirty(buffers[node.path]);
  const isOpen = node.kind === "file" && openTabs.includes(node.path);

  if (node.kind === "dir") {
    return (
      <div>
        <button
          className="w-full flex items-center gap-1 px-2 py-1 text-left text-white/70 hover:bg-white/5 rounded-[6px]"
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => toggleDir(node.path)}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {expanded ? <FolderOpen size={13} className="text-white/60" /> : <Folder size={13} className="text-white/60" />}
          <span className="truncate text-xs">{node.name}</span>
        </button>
        {expanded &&
          (node.children ?? []).map((c) => <TreeNode key={c.path} node={c} depth={depth + 1} />)}
      </div>
    );
  }

  return (
    <button
      className={`w-full flex items-center gap-1.5 px-2 py-1 text-left rounded-[6px] ${
        isOpen ? "bg-white/10 text-white" : "text-white/70 hover:bg-white/5"
      }`}
      style={{ paddingLeft: `${8 + depth * 14 + 14}px` }}
      onClick={() => openFile(node.path)}
      title={node.path}
    >
      <FileCode2 size={12} className="text-white/50 shrink-0" />
      <span className="truncate text-xs flex-1">{node.name}</span>
      {dirty && <span className="size-1.5 rounded-full bg-amber-400" aria-label="unsaved changes" />}
    </button>
  );
}

/**
 * Explorer rail â€” file tree over the workspace adapter, file search, and a
 * source-control outline. Git state is unavailable until Gate 2 binds a
 * real workspace; that is stated explicitly rather than simulated.
 */
export function ExplorerPanel() {
  const { explorerQuery, setExplorerQuery, openTabs } = useOmniWorkspaceStore();
  const [localQuery, setLocalQuery] = useState("");
  const query = explorerQuery || localQuery;

  const tree = useMemo(() => filterTree(SIMULATED_FILE_TREE, query), [query]);

  return (
    <aside
      className="w-60 shrink-0 border-r border-white/10 bg-[#0d0d0d] flex flex-col min-h-0"
      aria-label="Workspace explorer"
    >
      <div className="p-2 border-b border-white/10">
        <div className="flex items-center gap-1.5 bg-black/50 border border-white/10 rounded-[8px] px-2 py-1.5">
          <Search size={12} className="text-white/50" />
          <input
            value={query}
            onChange={(e) => {
              setLocalQuery(e.target.value);
              setExplorerQuery(e.target.value);
            }}
            placeholder="Search filesâ€¦"
            aria-label="Search workspace files"
            className="bg-transparent text-xs text-white/90 placeholder:text-white/50 outline-none w-full"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {tree.length === 0 ? (
          <p className="text-[11px] text-white/50 px-2 py-3">No files match â€œ{query}â€.</p>
        ) : (
          tree.map((n) => <TreeNode key={n.path} node={n} depth={0} />)
        )}
      </div>

      {/* Open editors */}
      {openTabs.length > 0 && (
        <div className="border-t border-white/10 p-2">
          <div className="text-[9px] uppercase tracking-widest text-white/50 px-1 mb-1">
            Open editors
          </div>
          <ul className="space-y-0.5">
            {openTabs.map((t) => (
              <li key={t} className="text-[10px] text-white/50 truncate px-1" title={t}>
                {t.split("/").pop()}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Source control outline â€” honest empty state until Gate 2 */}
      <div className="border-t border-white/10 p-2">
        <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-widest text-white/50 px-1 mb-1">
          <GitBranch size={10} /> Source control
        </div>
        <p className="text-[10px] text-white/50 px-1 leading-relaxed">
          No workspace bound â€” Git status, diffs and staging arrive with the Gate 2 workspace API.
        </p>
      </div>

      <div className="border-t border-white/10 p-2">
        <p className="text-[9px] text-white/50 px-1 flex items-center gap-1">
          <FileWarning size={9} /> SIMULATED workspace preview â€” not real repository files.
        </p>
      </div>
    </aside>
  );
}
