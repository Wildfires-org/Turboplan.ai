import type { Hono } from "hono";

import { authMiddleware } from "./auth.js";

/** AI endpoints that need no session, for the landing page's signup form. */
export const PUBLIC_AI_PATHS = [
  "/generate-titles",
  "/api/public/validate-prompt",
  "/api/public/enhance-prompt",
];

/**
 * The landing page is the only signed-out caller of {@link PUBLIC_AI_PATHS}.
 * A deployment without one (no `LANDING_URL`) asks for a session there, so
 * strangers cannot spend its AI credits. Call before mounting the routes.
 */
export const guardPublicAiRoutes = (router: Hono, landingUrl: string) => {
  if (landingUrl) {
    return;
  }
  for (const path of PUBLIC_AI_PATHS) {
    router.use(path, authMiddleware);
  }
};
