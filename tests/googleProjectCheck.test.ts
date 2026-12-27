import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, with no types
import { judge } from "../scripts/google-project-check.mjs";

const ID = "12-ab_c.apps.googleusercontent.com";

describe("is the Google project given to a build a real one", () => {
  it("a real pair is told its code is wrong", () => {
    expect(judge(ID, { error: "invalid_grant", error_description: "Malformed auth code." })).toBeNull();
  });
  it("Google's own answer to a made-up pair, 2026-12-27", () => {
    expect(judge(ID, { error: "invalid_client", error_description: "The OAuth client was not found." })).toContain("as a pair");
  });
  it("the two swapped, or a quote or an address around the ID", () => {
    for (const id of ["GOCSPX-x", `"${ID}"`, `https://${ID}`, `${ID}x`]) expect(judge(id, { error: "invalid_grant" })).toContain("CLIENT_ID");
  });
  it("no answer, or one it doesn't know, is never a pass", () => {
    for (const answer of [null, {}, { error: "server_error" }]) expect(judge(ID, answer)).toContain("no clear answer");
  });
});
