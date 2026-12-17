export interface EditActivityStep {
  at: number;
  after: number;
  step: string;
  detail?: string;
}

// Persist only the progress fields intended for display. The array is immutable
// so queued Convex writes cannot pick up events from a later tool.
export function appendEditActivity(
  steps: EditActivityStep[],
  { at, after, step, detail }: EditActivityStep,
): EditActivityStep[] {
  const title = step.trim().slice(0, 180);
  const summary = detail?.trim().slice(0, 180);
  const last = steps.at(-1);
  if (!title || (last?.after === after && last.step === title && last.detail === summary)) return steps;
  return [...steps.slice(-23), { at, after, step: title, ...(summary ? { detail: summary } : {}) }];
}
