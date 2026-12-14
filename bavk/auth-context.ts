import type { Context, MiddlewareHandler } from "hono";
import { makeFunctionReference } from "convex/server";
import { convexGetProjectOwner, getBavkConvexClientForUser, requestConvexClient } from "./convex-client";
import { getBavkInternalSecret } from "./env-config";

export interface RequestUserContext {
  userId?: string;
  email?: string;
  authToken?: string;
}

/**
 * Prefer the verified Convex identity. Only trusted internal requests may use
 * identity headers; a browser supplies just its WorkOS bearer token.
 */
export function getRequestUserContext(c: Context): RequestUserContext {
  const verified = c.get("verifiedUser") as RequestUserContext | undefined;
  if (verified) return verified;
  const expectedSecret = getBavkInternalSecret();
  const providedSecret = c.req.header("x-bavk-internal-secret")?.trim();

  const trustHeaders = Boolean(expectedSecret && expectedSecret === providedSecret);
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

const currentUserRef = makeFunctionReference<"query", Record<string, never>, {
  authId: string; email: string;
} | null>("auth:getCurrentUser");

export const bindRequestIdentity: MiddlewareHandler = async (c, next) => {
  const context = getRequestUserContext(c);
  if (!context.authToken) return next();
  const client = getBavkConvexClientForUser(context.authToken);
  if (!client) return c.json({ error: "Authentication service unavailable." }, 503);
  const user = await client.query(currentUserRef, {}).catch(() => null);
  if (!user?.authId) return c.json({ error: "Invalid session." }, 401);
  c.set("verifiedUser", { authToken: context.authToken, userId: user.authId, email: user.email });
  return requestConvexClient.run(client, next);
};

export async function assertProjectAccess({ projectId, userId }: {
  projectId: string; userId?: string;
}): Promise<{ ok: true } | { ok: false; status: 401 | 403 | 503; error: string }> {
  if (!userId) return { ok: false, status: 401, error: "Authentication required." };
  try {
    const owner = await convexGetProjectOwner(projectId);
    return owner === userId ? { ok: true } : { ok: false, status: 403, error: "Project not accessible." };
  } catch {
    return { ok: false, status: 503, error: "Could not verify project ownership. Please retry." };
  }
}
