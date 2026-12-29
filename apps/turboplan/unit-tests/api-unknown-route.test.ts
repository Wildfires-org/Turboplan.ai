import assert from "node:assert";
import { describe, it } from "node:test";

import * as unknownRoute from "../app/api/[[...path]]/route";

describe("unknown /api routes", () => {
  it("answer a JSON 404 for every method", async () => {
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
      const response = unknownRoute[method]();
      assert.strictEqual(response.status, 404, method);
      assert.deepStrictEqual(await response.json(), { error: "Not found" });
    }
  });
});
