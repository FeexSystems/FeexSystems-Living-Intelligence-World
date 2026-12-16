/** Deterministic shared interaction lifecycle. World Model/Evidence Fabric remain canonical. */
import type { LabZoneId } from "./lab-zones";
import type { LabInteraction, LabIntent } from "./lab-interactions";
export type LabInteractionPhase = "requested" | "navigating" | "arrived" | "orienting" | "inspecting" | "awaiting-confirmation" | "executing-simulation" | "presenting-result" | "completed" | "cancelled" | "unreachable" | "failed";
export interface LabInteractionSession { readonly sessionId: string; readonly interactionId: string; readonly zoneId: LabZoneId; readonly phase: LabInteractionPhase; readonly intent: LabIntent; readonly startedAt: number; readonly updatedAt: number; readonly result?: Readonly<Record<string, unknown>>; readonly error?: string; }
export type LabInteractionEvent = { type: "NAVIGATION_STARTED" } | { type: "ARRIVED" } | { type: "ORIENTATION_STARTED" } | { type: "ORIENTED" } | { type: "INSPECTION_STARTED" } | { type: "INSPECTION_COMPLETE" } | { type: "CONFIRMED" } | { type: "RESULT_READY"; result: Readonly<Record<string, unknown>> } | { type: "COMPLETED" } | { type: "CANCELLED" } | { type: "UNREACHABLE"; reason?: string } | { type: "FAILED"; reason: string };
const allowed: Record<LabInteractionPhase, readonly LabInteractionEvent["type"][]> = { requested: ["NAVIGATION_STARTED","CANCELLED","FAILED"], navigating: ["ARRIVED","UNREACHABLE","CANCELLED","FAILED"], arrived: ["ORIENTATION_STARTED","INSPECTION_STARTED","CANCELLED","FAILED"], orienting: ["ORIENTED","CANCELLED","FAILED"], inspecting: ["INSPECTION_COMPLETE","CANCELLED","FAILED"], "awaiting-confirmation": ["CONFIRMED","CANCELLED"], "executing-simulation": ["RESULT_READY","CANCELLED","FAILED"], "presenting-result": ["COMPLETED","CANCELLED","FAILED"], completed: [], cancelled: [], unreachable: [], failed: [] };
export function canTransitionInteraction(phase: LabInteractionPhase, event: LabInteractionEvent): boolean { return allowed[phase].includes(event.type); }
export function startInteractionSession(interaction: LabInteraction, now = Date.now(), sessionId = `${interaction.zoneId}:${interaction.id}:${now}`): LabInteractionSession { return { sessionId, interactionId: interaction.id, zoneId: interaction.zoneId, phase: "requested", intent: interaction.intent, startedAt: now, updatedAt: now }; }
export function transitionInteractionSession(session: LabInteractionSession, event: LabInteractionEvent, now = Date.now()): LabInteractionSession {
  if (!canTransitionInteraction(session.phase,event)) throw new Error(`Invalid interaction transition ${session.phase} -> ${event.type}`);
  let phase: LabInteractionPhase;
  switch(event.type) {
    case "NAVIGATION_STARTED": phase="navigating"; break; case "ARRIVED": phase="arrived"; break;
    case "ORIENTATION_STARTED": phase="orienting"; break; case "ORIENTED": case "INSPECTION_STARTED": phase="inspecting"; break;
    case "INSPECTION_COMPLETE": phase=session.intent.type==="OPERATE" ? "awaiting-confirmation" : "presenting-result"; break;
    case "CONFIRMED": phase="executing-simulation"; break; case "RESULT_READY": phase="presenting-result"; break;
    case "COMPLETED": phase="completed"; break; case "CANCELLED": phase="cancelled"; break;
    case "UNREACHABLE": phase="unreachable"; break; case "FAILED": phase="failed"; break;
  }
  return { ...session, phase, updatedAt: now, ...(event.type==="RESULT_READY" ? {result:event.result} : {}), ...((event.type==="FAILED"||event.type==="UNREACHABLE")&&event.reason ? {error:event.reason} : {}) };
}
export function interactionRequiresConfirmation(interaction: LabInteraction): boolean { return interaction.intent.type==="OPERATE" || interaction.requiresConfirmation===true; }
export function isSimulationOnlyInteraction(interaction: LabInteraction): boolean { return interaction.intent.type!=="OPERATE" || (interaction.allowedTools?.length===1 && interaction.allowedTools[0]==="simulation-only"); }