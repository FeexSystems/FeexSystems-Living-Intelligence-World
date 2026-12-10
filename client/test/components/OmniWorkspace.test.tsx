import { describe, it, expect, beforeEach } from "vitest";
import { useOmniWorkspaceStore, isBufferDirty } from "@/components/omni/workspace/workspaceStore";
import { simulatedFileContent } from "@/components/omni/workspace/mockWorkspace";

const FILE = "feex-omni-ide/src/orchestration.ts";

describe("omni workspace store", () => {
  beforeEach(() => {
    useOmniWorkspaceStore.getState().resetWorkspacePanels();
    useOmniWorkspaceStore.getState().selectProject(null);
  });

  it("opens a file tab and materializes a clean buffer", () => {
    const s = useOmniWorkspaceStore.getState();
    s.openFile(FILE);
    const file = simulatedFileContent(FILE);
    s.ensureBuffer(FILE, "typescript", file!.content);

    const st = useOmniWorkspaceStore.getState();
    expect(st.openTabs).toContain(FILE);
    expect(st.activeTab).toBe(FILE);
    expect(isBufferDirty(st.buffers[FILE])).toBe(false);
  });

  it("tracks dirty state and clears it on save", () => {
    const s = useOmniWorkspaceStore.getState();
    s.openFile(FILE);
    const file = simulatedFileContent(FILE);
    s.ensureBuffer(FILE, "typescript", file!.content);
    s.updateBuffer(FILE, "edited content");

    expect(isBufferDirty(useOmniWorkspaceStore.getState().buffers[FILE])).toBe(true);

    useOmniWorkspaceStore.getState().saveBuffer(FILE);
    const buf = useOmniWorkspaceStore.getState().buffers[FILE];
    expect(buf.content).toBe("edited content");
    expect(isBufferDirty(buf)).toBe(false);
  });

  it("reverts a buffer to its saved content", () => {
    const s = useOmniWorkspaceStore.getState();
    s.openFile(FILE);
    const file = simulatedFileContent(FILE);
    s.ensureBuffer(FILE, "typescript", file!.content);
    s.updateBuffer(FILE, "dirty");
    s.revertBuffer(FILE);
    expect(useOmniWorkspaceStore.getState().buffers[FILE].content).toBe(file!.content);
  });

  it("closing the active tab falls back to the previous tab or STAGE", () => {
    const s = useOmniWorkspaceStore.getState();
    s.openFile(FILE);
    const OTHER = "feex-omni-ide/package.json";
    s.openFile(OTHER);
    s.closeTab(OTHER);
    let st = useOmniWorkspaceStore.getState();
    expect(st.activeTab).toBe(FILE);
    s.closeTab(FILE);
    st = useOmniWorkspaceStore.getState();
    expect(st.activeTab).toBe("stage");
    expect(st.buffers[FILE]).toBeUndefined();
  });

  it("selecting a different project resets editor state", () => {
    const s = useOmniWorkspaceStore.getState();
    s.openFile(FILE);
    s.selectProject({ id: "p2", name: "Other" });
    const st = useOmniWorkspaceStore.getState();
    expect(st.openTabs).toEqual([]);
    expect(st.activeTab).toBe("stage");
    expect(st.buffers).toEqual({});
  });
});
