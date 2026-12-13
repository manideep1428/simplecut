/// <reference types="@cloudflare/workers-types" />
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { EditWorkerClaim } from "./convex-client";
import { executeReservedWorkflow } from "./gemini-routes";
import { withWorkerBindings } from "./runtime-io";
export { default } from "./worker";

export class EditWorkflow extends WorkflowEntrypoint<Record<string, unknown>, EditWorkerClaim> {
  override async run(event: WorkflowEvent<EditWorkerClaim>, step: WorkflowStep) {
    await step.do("Run reserved edit", { timeout: "65 minutes", retries: { limit: 2, delay: "3 seconds" } },
      () => withWorkerBindings(this.env, () => executeReservedWorkflow(event.payload)));
  }
}
