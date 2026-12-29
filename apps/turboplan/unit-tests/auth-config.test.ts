import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { authConfig, isOnRoute } from "../app/(auth)/auth.config";

type AuthorizedParams = Parameters<typeof authConfig.callbacks.authorized>[0];

const APP_ORIGIN = "http://localhost:3000";
const PUBLIC_DIR = path.join(__dirname, "..", "public");

/** Runs the middleware `authorized` callback for a URL path. */
const authorize = (pathAndQuery: string, isLoggedIn: boolean) => {
  const nextUrl = new URL(pathAndQuery, APP_ORIGIN);
  const auth = isLoggedIn
    ? { user: { id: "user-1" }, expires: "2099-01-01T00:00:00.000Z" }
    : null;
  return authConfig.callbacks.authorized({
    auth,
    request: { nextUrl },
  } as unknown as AuthorizedParams);
};

const assertRedirectsHome = (result: ReturnType<typeof authorize>) => {
  assert.ok(result instanceof Response, "expected a redirect Response");
  assert.strictEqual(result.headers.get("location"), `${APP_ORIGIN}/`);
};

/** Asserts a redirect to login carrying `callbackUrl` (none for `/`). */
const assertRedirectsToLogin = (
  result: ReturnType<typeof authorize>,
  callbackUrl: string | null,
) => {
  assert.ok(result instanceof Response, "expected a redirect Response");
  const location = new URL(result.headers.get("location") ?? "");
  assert.strictEqual(location.origin, APP_ORIGIN);
  assert.strictEqual(location.pathname, "/login");
  assert.strictEqual(location.searchParams.get("callbackUrl"), callbackUrl);
};

describe("isOnRoute", () => {
  it("matches the route itself", () => {
    assert.strictEqual(isOnRoute("/login", "/login"), true);
  });

  it("matches nested paths under the route", () => {
    assert.strictEqual(isOnRoute("/login/x", "/login"), true);
    assert.strictEqual(isOnRoute("/setup/personal", "/setup"), true);
  });

  it("does not match a sibling that shares the prefix", () => {
    assert.strictEqual(isOnRoute("/login-co", "/login"), false);
    assert.strictEqual(isOnRoute("/registered-agents", "/register"), false);
    assert.strictEqual(isOnRoute("/verifyco", "/verify"), false);
    assert.strictEqual(isOnRoute("/ingestion-team", "/ingest"), false);
  });

  it("does not match a slug-prefixed dashboard path", () => {
    assert.strictEqual(
      isOnRoute("/registered-agents/office", "/register"),
      false,
    );
  });

  it("only matches at the start of the path", () => {
    assert.strictEqual(isOnRoute("/usfs/login", "/login"), false);
    assert.strictEqual(isOnRoute("/", "/login"), false);
  });
});

describe("authConfig.callbacks.authorized", () => {
  describe("logged in", () => {
    it("allows an org whose slug starts with a public route name", () => {
      assert.strictEqual(authorize("/registered-agents/office", true), true);
      assert.strictEqual(authorize("/login-team", true), true);
      assert.strictEqual(authorize("/check-emails-co", true), true);
    });

    it("allows dashboard pages", () => {
      assert.strictEqual(
        authorize("/usfs/my-projects/jackson-creek/tasks", true),
        true,
      );
    });

    it("sends the user home from logged-out-only routes", () => {
      assertRedirectsHome(authorize("/login", true));
      assertRedirectsHome(authorize("/register", true));
      assertRedirectsHome(authorize("/check-email", true));
      assertRedirectsHome(authorize("/login/x", true));
    });

    it("lets /verify handle the sign-in itself", () => {
      assert.strictEqual(authorize("/verify?token=abc", true), true);
    });
  });

  describe("logged out", () => {
    it("allows public routes and their nested paths", () => {
      assert.strictEqual(authorize("/login", false), true);
      assert.strictEqual(authorize("/register", false), true);
      assert.strictEqual(authorize("/self-service/start", false), true);
      assert.strictEqual(authorize("/check-email", false), true);
      assert.strictEqual(authorize("/logout", false), true);
    });

    it("matches on the pathname only, ignoring the query string", () => {
      assert.strictEqual(authorize("/verify?token=abc", false), true);
      assertRedirectsToLogin(
        authorize("/usfs?next=/login", false),
        "/usfs?next=/login",
      );
    });

    it("requires a session for org slugs that start with a public route name", () => {
      assertRedirectsToLogin(authorize("/verifyco", false), "/verifyco");
      assertRedirectsToLogin(
        authorize("/registered-agents", false),
        "/registered-agents",
      );
      assertRedirectsToLogin(
        authorize("/login-team/office", false),
        "/login-team/office",
      );
    });

    it("sends the dashboard, profile and setup to login, keeping the target", () => {
      assertRedirectsToLogin(authorize("/", false), null);
      assertRedirectsToLogin(authorize("/usfs", false), "/usfs");
      assertRedirectsToLogin(
        authorize("/usfs/my-projects/jackson-creek", false),
        "/usfs/my-projects/jackson-creek",
      );
      assertRedirectsToLogin(authorize("/profile", false), "/profile");
      assertRedirectsToLogin(
        authorize("/setup/personal", false),
        "/setup/personal",
      );
    });

    it("leaves API routes, the Sentry tunnel and invitations alone", () => {
      assert.strictEqual(authorize("/api/auth/token", false), true);
      assert.strictEqual(authorize("/api/chat", false), true);
      assert.strictEqual(authorize("/monitoring?o=1", false), true);
      assert.strictEqual(authorize("/invite/abc123", false), true);
    });

    it("serves every file in public/", () => {
      const files = fs
        .readdirSync(PUBLIC_DIR, { recursive: true, withFileTypes: true })
        // `_headers` configures the host; it is never served.
        .filter((entry) => entry.isFile() && entry.name !== "_headers")
        .map((entry) => {
          const file = path.join(entry.parentPath, entry.name);
          return `/${path.relative(PUBLIC_DIR, file)}`;
        });

      assert.ok(files.length > 0);
      for (const file of files) {
        assert.strictEqual(authorize(file, false), true, file);
      }
    });

    it("404s files that do not exist, signed in or not", () => {
      for (const file of [
        "/docker-compose.yml",
        "/config.json",
        "/.env",
        "/.git/config",
        "/_next/routes-manifest.json",
        "/usfs/config.js",
      ]) {
        for (const isLoggedIn of [false, true]) {
          const result = authorize(file, isLoggedIn);
          assert.ok(result instanceof Response, file);
          assert.strictEqual(result.status, 404, file);
        }
      }
    });

    it("guards org slugs that start with an unguarded route name", () => {
      assertRedirectsToLogin(authorize("/apiary", false), "/apiary");
      assertRedirectsToLogin(
        authorize("/invited-guests", false),
        "/invited-guests",
      );
    });
  });
});
