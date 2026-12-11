import type { AuthConfig } from "convex/server";

const workosClientId = process.env.WORKOS_CLIENT_ID?.trim() || "";

/**
 * Convex JWT validation configuration for WorkOS AuthKit tokens.
 * Validates both SSO / AuthKit (`https://api.workos.com/`) and
 * User Management (`https://api.workos.com/user_management/<clientId>`) tokens.
 */
const authConfig: AuthConfig = {
  providers: workosClientId
    ? [
        {
          type: "customJwt",
          issuer: "https://api.workos.com/",
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${workosClientId}`,
          applicationID: workosClientId,
        },
        {
          type: "customJwt",
          issuer: `https://api.workos.com/user_management/${workosClientId}`,
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${workosClientId}`,
        },
      ]
    : [],
};

export default authConfig;
