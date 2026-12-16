import { describe, expect, it } from "vitest";
import { LAB_INTERACTIONS } from "./lab-interactions";
import { canTransitionInteraction, startInteractionSession, transitionInteractionSession } from "./lab-interaction-lifecycle";
describe("shared FEEX-SORL interaction lifecycle",()=>{
 it("moves a zone interaction through arrival, inspection and completion",()=>{
  const item=LAB_INTERACTIONS["command-centre"][0]; let s=startInteractionSession(item,100,"test");
  s=transitionInteractionSession(s,{type:"NAVIGATION_STARTED"},110); s=transitionInteractionSession(s,{type:"ARRIVED"},120);
  s=transitionInteractionSession(s,{type:"ORIENTATION_STARTED"},130); s=transitionInteractionSession(s,{type:"ORIENTED"},140);
  s=transitionInteractionSession(s,{type:"INSPECTION_COMPLETE"},150); expect(s.phase).toBe("presenting-result");
  s=transitionInteractionSession(s,{type:"COMPLETED"},160); expect(s.phase).toBe("completed");
 });
 it("holds OPERATE in confirmation until explicit confirmation",()=>{
  const item=LAB_INTERACTIONS["command-centre"].find(x=>x.intent.type==="OPERATE")!; let s=startInteractionSession(item);
  s=transitionInteractionSession(s,{type:"NAVIGATION_STARTED"}); s=transitionInteractionSession(s,{type:"ARRIVED"});
  s=transitionInteractionSession(s,{type:"ORIENTATION_STARTED"}); s=transitionInteractionSession(s,{type:"ORIENTED"});
  s=transitionInteractionSession(s,{type:"INSPECTION_COMPLETE"}); expect(s.phase).toBe("awaiting-confirmation");
  expect(canTransitionInteraction(s.phase,{type:"RESULT_READY",result:{}})).toBe(false);
  s=transitionInteractionSession(s,{type:"CONFIRMED"}); s=transitionInteractionSession(s,{type:"RESULT_READY",result:{simulated:true}});
  expect(s.phase).toBe("presenting-result");
 });
 it("marks blocked routes as unreachable",()=>{let s=startInteractionSession(LAB_INTERACTIONS["command-centre"][0]); s=transitionInteractionSession(s,{type:"NAVIGATION_STARTED"}); s=transitionInteractionSession(s,{type:"UNREACHABLE",reason:"No verified route"}); expect(s.phase).toBe("unreachable"); expect(s.error).toBe("No verified route");});
});