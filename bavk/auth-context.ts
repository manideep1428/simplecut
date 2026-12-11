import type { Context } from "hono";
import { convexGetProjectOwner } from "./convex-client";

export interface RequestUserContext {
  userId?: string;
  email?: string;
  authToken?: string;
}

/**
 * Extracts WorkOS user identity headers forwarded by `simplecut`'s authenticated
 * Next.js proxy (or Bearer access token).
 */
export function getRequestUserContext(c: Context): RequestUserContext {
  const expectedSecret = process.env.BAVK_INTERNAL_SECRET?.trim();
  const providedSecret = c.req.header("x-bavk-internal-secret")?.trim();

  const trustHeaders = !expectedSecret || expectedSecret === providedSecret;
  const userId = trustHeaders
    ? c.req.header("x-workos-user-id")?.trim() || undefined
    : undefined;
  const email = trustHeaders
    ? c.req.header("x-workos-user-email")?.trim() || undefined
    : undefined;

  const authHeader = c.req.header("authorization")?.trim();
  const bearer = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim() || undefined
    : undefined;

  return {
    userId,
    email,
    authToken: bearer,
  };
}

/**
 * Ensures the caller owns `projectId` when an authenticated user context is present
 * and the project already has a recorded owner in Convex.
 */
export async function assertProjectAccess({
  projectId,
  userId,
}: {
  projectId: string;
  userId?: string;
}): Promise<{ ok: true } | { ok: false; status: 403; error: string }> {
  if (!userId || !projectId) return { ok: true };
  const ownerId = await convexGetProjectOwner(projectId);
  if (ownerId && ownerId !== userId) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: This project belongs to another user.",
    };
  }
  return { ok: true };
}
