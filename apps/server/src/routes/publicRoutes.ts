import type { Hono } from "hono";

import { getApiEnv, getReleaseInfo } from "@wildfires-org/turboplan-env";
import {
  isBillingPackageEnabled,
  isSigningPackageEnabled,
} from "@wildfires-org/turboplan-feature-flags";
import { internalEmailRouter } from "@wildfires-org/turboplan-mail/server";
import {
  publicCommentsRouter,
  publicImagesRouter,
  publicModulesRouter,
  publicOfficesRouter,
  publicOrganizationsRouter,
  publicProjectsRouter,
  publicTemplatesRouter,
  publicTimelineRouter,
} from "@wildfires-org/turboplan-public/server";
import { searchRouter } from "@wildfires-org/turboplan-search/server";
import {
  BUCKET_UPLOAD_PATH,
  bucketUploadRouter,
  publicUploadRouter,
} from "@wildfires-org/turboplan-upload/server";
import { publicInvitationsRouter } from "@wildfires-org/turboplan-workspace/server";

import { magicLinkAnalyticsMiddleware } from "../middleware/magic-link-analytics.js";
import { guardPublicAiRoutes } from "../middleware/public-ai.js";
import { createIpRateLimitMiddleware } from "../utils/ip-rate-limit.js";
import { tokenRouter } from "./auth/token.js";
import { publicEnhanceProjectPromptRouter } from "./enhance-project-prompt.js";
import { generateTitleRouter } from "./generate-title.js";
import { publicValidateProjectPromptRouter } from "./validate-project-prompt.js";

// Anonymous presigns for documents attached on the landing page. There is no
// identity to gate on, so the per-IP limit is the abuse control: 10/min is two
// full attempts at the 5-file maximum. On Workers it is enforced by the
// PUBLIC_UPLOAD_RATE_LIMITER binding (wrangler.jsonc, same 10 per 60 s), not
// per isolate.
const publicUploadRateLimit = createIpRateLimitMiddleware({
  binding: "PUBLIC_UPLOAD_RATE_LIMITER",
  windowMs: 60_000,
  maxRequests: 10,
});

/**
 * Registers all PUBLIC routes that do NOT require authentication.
 *
 * IMPORTANT: All routes registered here are accessible without authentication.
 * Only add routes here if they are intentionally public-facing.
 */
export async function registerPublicRoutes(router: Hono) {
  // Health check endpoint
  router.get("/health", (c) => {
    return c.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      release: getReleaseInfo(),
    });
  });

  guardPublicAiRoutes(router, getApiEnv().LANDING_URL);

  // Title generation endpoint (no auth required with a landing page)
  router.route("/", generateTitleRouter);

  // Public search endpoint
  router.route("/api/search", searchRouter);

  // Public routes (no authentication required)
  router.route("/api/public/projects", publicProjectsRouter);
  router.route("/api/public/projects", publicModulesRouter);
  router.route("/api/public/projects", publicCommentsRouter);
  router.route("/api/public/images", publicImagesRouter);
  router.route("/api/public/organizations", publicOrganizationsRouter);
  router.route("/api/public/offices", publicOfficesRouter);
  router.route("/api/public/templates", publicTemplatesRouter);
  router.route("/api/public/projects", publicTimelineRouter);

  // Public project prompt validation endpoint (no auth with a landing page)
  router.route("/api/public", publicValidateProjectPromptRouter);

  // Public project prompt enhancement endpoint (no auth with a landing page)
  router.route("/api/public", publicEnhanceProjectPromptRouter);

  // Landing-page document attachments (no auth, per-IP rate limited)
  router.use("/api/public/uploads/*", publicUploadRateLimit);
  router.route("/api/public/uploads", publicUploadRouter);

  // Browser PUTs of presigned uploads when storage is an R2 bucket binding
  // (the signed token in the URL is the authorization; 404 otherwise)
  router.route(BUCKET_UPLOAD_PATH, bucketUploadRouter);

  // Public invitation details (for acceptance page before login)
  router.route("/api/public/invitations", publicInvitationsRouter);

  // Internal authentication endpoints (protected by INTERNAL_API_SECRET header)
  // Used for magic link emails during registration/login
  router.use("/internal/auth/magic-link", magicLinkAnalyticsMiddleware);
  router.route("/internal/auth", internalEmailRouter);

  // Public token endpoint - converts session cookie to API token
  // Must be mounted BEFORE authMiddleware since it's the entry point for authentication
  router.route("/api/auth", tokenRouter);

  // Documenso signing webhook (uses its own secret header for auth)
  if (isSigningPackageEnabled()) {
    const { signingWebhookRouter } = await import(
      "@wildfires-org/turboplan-signing/server"
    );
    router.route("/api/webhooks/signing", signingWebhookRouter);
  }

  // Stripe billing webhook (authenticated via Stripe signature only) and the
  // manual seat-reconciliation endpoint (authenticated via the RECONCILE_SECRET
  // header). Registered here in the pre-auth section so they bypass both the
  // `/api/webhooks/*` API-key middleware and the `/api/*` authMiddleware —
  // Stripe sends neither an API key nor a session token, and external
  // schedulers hitting /reconcile carry no session either.
  if (isBillingPackageEnabled()) {
    const { stripeWebhookRouter, reconcileRouter } = await import(
      "@wildfires-org/turboplan-billing/server"
    );
    router.route("/api/billing/stripe-webhook", stripeWebhookRouter);
    router.route("/api/billing/reconcile", reconcileRouter);
  }
}
