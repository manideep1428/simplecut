/**
 * Internal E2B sandbox execution helpers used silently by editing plugins and media tools.
 * Intentionally registers zero standalone sandbox chat tools or UI cards.
 */
export {
  DEFAULT_E2B_MAX_SESSION_MS,
  DEFAULT_E2B_REQUEST_TIMEOUT_MS,
  DEFAULT_E2B_TIMEOUT_MS,
  MAX_E2B_TIMEOUT_MS,
  disposeIdleE2BSandboxes,
  getE2BConfig,
  isE2BConfigured,
  normalizeE2BTimeoutMs,
  quoteSandboxArg,
  runMediaTaskInE2B,
  runMultiOutputTaskInE2B,
  type CreateSandboxHandleFn,
  type E2BConfig,
  type E2BOutputTarget,
  type E2BStagedFile,
  type RunMediaTaskInE2BRequest,
  type RunMediaTaskInE2BResult,
  type RunMultiOutputTaskInE2BRequest,
  type RunMultiOutputTaskInE2BResult,
  type SandboxExecutionHandle,
} from "./client";
export {
  SIMPLECUT_MEDIA_TEMPLATE_NAME,
  buildSimpleCutE2BTemplate,
  buildSimpleCutMediaTemplateDefinition,
  type SimpleCutTemplateBuildOptions,
} from "./template";
