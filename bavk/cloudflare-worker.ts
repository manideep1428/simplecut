/// <reference types="@cloudflare/workers-types" />
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { EditWorkerClaim } from "./convex-client";
import { executeReservedWorkflow } from "./gemini-routes";
import { withWorkerBindings } from "./runtime-io";
import { renderLayerAttempt, type LayerClaim } from "./plugins/html-motion/worker-jobs";
export { default } from "./worker";

type Work = EditWorkerClaim | LayerClaim;

export class EditWorkflow extends WorkflowEntrypoint<Record<string, unknown>, Work> {
  override async run(event: WorkflowEvent<Work>, step: WorkflowStep) {
    const claim = event.payload;
    if ("kind" in claim) {
      await step.do("Render Studio animation", { timeout: "65 minutes", retries: { limit: 2, delay: "3 seconds" } },
        () => withWorkerBindings(this.env, () => renderLayerAttempt(claim)));
      return;
    }
    // A step that ran out of requests or lost its worker is repeated in a new
    // invocation, which continues the edit from the turn's saved stages.
    await step.do("Run reserved edit", { timeout: "65 minutes", retries: { limit: 3, delay: "5 seconds", backoff: "linear" } },
      (ctx) => withWorkerBindings(this.env, () => executeReservedWorkflow(claim, ctx.attempt)));
  }
}
