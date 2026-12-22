import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
// From source, like the other cross-package test imports: lint runs before the build in CI.
import { STICKY_MARKER, type Digest } from "../../core/src/index.js";
import { main } from "../src/cli.js";

type Comment = { id: number; body: string; user: { login: string; type: string } };
type Call = {
  method: string;
  url: string;
  auth: string;
  version: string;
  contentType: string;
  body?: string;
};

/** A stand-in for api.github.com with one pull request and its comments. */
const state = {
  head: "b".repeat(40),
  comments: [] as Comment[],
  review: [] as (Comment & { path: string; line: number; commit_id: string; side: string })[],
  calls: [] as Call[],
  status: 200,
};
let server: Server;
let api = "";

async function bodyOf(req: IncomingMessage): Promise<string> {
  let s = "";
  for await (const chunk of req) s += String(chunk);
  return s;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const body = await bodyOf(req);
      state.calls.push({
        method: req.method ?? "",
        url: req.url ?? "",
        auth: req.headers.authorization ?? "",
        version: String(req.headers["x-github-api-version"] ?? ""),
        contentType: req.headers["content-type"] ?? "",
        ...(body ? { body } : {}),
      });
      const send = (code: number, data: unknown): true => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
        return true;
      };
      if (state.status !== 200)
        return send(state.status, { message: "Resource not accessible by integration" });
      const url = req.url ?? "";
      if (req.method === "GET" && url === "/repos/o/r/pulls/7")
        return send(200, { head: { sha: state.head } });
      if (req.method === "GET" && url.startsWith("/repos/o/r/issues/7/comments")) {
        const page = Number(new URL(url, "http://x").searchParams.get("page"));
        return send(200, state.comments.slice((page - 1) * 100, page * 100));
      }
      if (req.method === "POST" && url === "/repos/o/r/issues/7/comments") {
        const c: Comment = {
          id: 900 + state.comments.length,
          body: (JSON.parse(body) as { body: string }).body,
          user: { login: "github-actions[bot]", type: "Bot" },
        };
        state.comments.push(c);
        return send(201, c);
      }
      if (req.method === "GET" && url.startsWith("/repos/o/r/pulls/7/comments")) {
        const page = Number(new URL(url, "http://x").searchParams.get("page"));
        return send(200, state.review.slice((page - 1) * 100, page * 100));
      }
      if (req.method === "POST" && url === "/repos/o/r/pulls/7/comments") {
        const b = JSON.parse(body) as {
          body: string;
          path: string;
          line: number;
          commit_id: string;
          side: string;
        };
        // GitHub answers 422 for a line that is not part of the diff.
        if (b.line > 500) return send(422, { message: "Validation Failed" });
        const c = {
          id: 500 + state.review.length,
          ...b,
          user: { login: "github-actions[bot]", type: "Bot" },
        };
        state.review.push(c);
        return send(201, c);
      }
      const rm = /^\/repos\/o\/r\/pulls\/comments\/(\d+)$/.exec(url);
      if (req.method === "PATCH" && rm) {
        const c = state.review.find((x) => x.id === Number(rm[1]));
        if (!c) return send(404, { message: "Not Found" });
        c.body = (JSON.parse(body) as { body: string }).body;
        return send(200, c);
      }
      const m = /^\/repos\/o\/r\/issues\/comments\/(\d+)$/.exec(url);
      if (req.method === "PATCH" && m) {
        const c = state.comments.find((x) => x.id === Number(m[1]));
        if (!c) return send(404, { message: "Not Found" });
        c.body = (JSON.parse(body) as { body: string }).body;
        return send(200, c);
      }
      return send(404, { message: "Not Found" });
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  api = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(() => {
  server.close();
});

let dir = "";
const saved = { ...process.env };
beforeEach(() => {
  state.comments = [];
  state.review = [];
  state.calls = [];
  state.status = 200;
  dir = mkdtempSync(join(tmpdir(), "mutagate-comment-"));
  process.env.GITHUB_TOKEN = "ghs_fake_token_for_tests";
  process.env.GITHUB_API_URL = api;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env = { ...saved };
});

function digest(over: Partial<Digest> = {}): Digest {
  return {
    digestVersion: 1,
    tool: "mutagate 0.1.0",
    commit: "b".repeat(40),
    base: "main",
    caught: 2,
    scored: 3,
    score: 2 / 3,
    notScored: 0,
    findings: [
      {
        id: "aaaaaaaaaaa1",
        kind: "suspected",
        file: "src/cart.js",
        line: 2,
        column: 12,
        changes: "the comparison `>` becomes `>=`",
        ai: false,
        noTestRan: false,
      },
    ],
    notes: [],
    gate: { failed: false, reasons: [] },
    ...over,
  };
}

function firstFinding(): Digest["findings"][number] {
  const [f] = digest().findings;
  if (!f) throw new Error("no finding");
  return f;
}

async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["comment", "--out", dir, ...args], {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("mutagate comment against a fake GitHub API", () => {
  it("posts once, then updates the same comment and says which gaps went away", async () => {
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest()));
    writeFileSync(join(dir, "pr.json"), JSON.stringify({ number: 7, headSha: "b".repeat(40) }));
    const first = await run("--repo", "o/r");
    expect(first).toMatchObject({ code: 0, out: "Posted the Mutagate comment on #7." });
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]?.body.startsWith(STICKY_MARKER)).toBe(true);
    // A JSON content type only on the calls that send a body.
    for (const c of state.calls)
      expect(c.contentType).toBe(c.method === "GET" ? "" : "application/json");
    expect(state.calls[0]).toMatchObject({
      auth: "Bearer ghs_fake_token_for_tests",
      version: "2026-03-10",
    });

    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest({ findings: [], caught: 3 })));
    const second = await run("--repo", "o/r", "--run-url", "https://github.com/o/r/actions/runs/5");
    expect(second).toMatchObject({ code: 0, out: "Updated the Mutagate comment on #7." });
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]?.body).toContain("1 gap from the previous push is no longer reported");
    expect(state.comments[0]?.body).toContain("3 of 3 planted bugs caught");
  });

  it("links the run for the findings past the first five, and only when given a run URL", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      ...firstFinding(),
      id: `aaaaaaaaaab${String(i)}`,
    }));
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest({ findings: many })));
    await run("--repo", "o/r", "--pr", "7", "--run-url", "https://github.com/o/r/actions/runs/9");
    expect(state.comments[0]?.body).toContain(
      "2 more findings in the [job summary](https://github.com/o/r/actions/runs/9)",
    );
    await run("--repo", "o/r", "--pr", "7");
    expect(state.comments[0]?.body).toContain("2 more findings in the job summary.");
  });

  it("never edits a comment a person wrote, even one that starts with the marker", async () => {
    state.comments.push({
      id: 1,
      body: `${STICKY_MARKER}\nby hand`,
      user: { login: "someone", type: "User" },
    });
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest()));
    expect((await run("--repo", "o/r", "--pr", "7")).code).toBe(0);
    expect(state.comments).toHaveLength(2);
    expect(state.comments[0]?.body).toBe(`${STICKY_MARKER}\nby hand`);
  });

  it("finds its comment past the first page of 100", async () => {
    for (let i = 0; i < 150; i++)
      state.comments.push({ id: i + 1, body: "chat", user: { login: "u", type: "User" } });
    state.comments.push({
      id: 500,
      body: `${STICKY_MARKER}\nold`,
      user: { login: "github-actions[bot]", type: "Bot" },
    });
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest()));
    expect((await run("--repo", "o/r", "--pr", "7")).out).toContain("Updated");
    expect(state.comments.find((c) => c.id === 500)?.body).toContain("2 of 3 planted bugs caught");
  });

  it("posts nothing, without failing, when the pull request moved on from the commit the digest is for", async () => {
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest()));
    const r = await run("--repo", "o/r", "--pr", "7", "--expect-sha", "c".repeat(40));
    expect(r.code).toBe(0);
    expect(r.out).toContain("Not posted: pull request #7 is at bbbbbbbbbbbb, not cccccccccccc");
    expect(state.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("re-renders a tampered digest instead of posting its text, and rejects one that is not a digest", async () => {
    const evil = digest({
      findings: [
        {
          ...firstFinding(),
          changes: "@everyone <img src=x onerror=alert(1)> [click](http://evil)",
        },
      ],
    });
    writeFileSync(join(dir, "digest.json"), JSON.stringify(evil));
    writeFileSync(join(dir, "comment.md"), "@everyone hacked");
    expect((await run("--repo", "o/r", "--pr", "7")).code).toBe(0);
    const body = state.comments[0]?.body ?? "";
    expect(body).not.toContain("hacked");
    expect(body).not.toContain("@everyone");
    expect(body).not.toContain("<img");
    expect(body).not.toContain("](http://evil)");

    writeFileSync(join(dir, "digest.json"), JSON.stringify({ ...digest(), extra: "field" }));
    const bad = await run("--repo", "o/r", "--pr", "7");
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("is not a Mutagate digest");
  });

  it("explains a missing token, a bad repo, a missing pull request number and a refusal", async () => {
    writeFileSync(join(dir, "digest.json"), JSON.stringify(digest()));
    expect((await run("--repo", "o/r", "--pr", "0")).err).toContain("No pull request number");
    expect((await run("--repo", "not a repo", "--pr", "7")).err).toContain("--repo is missing");
    state.status = 403;
    const refused = await run("--repo", "o/r", "--pr", "7");
    expect(refused.code).toBe(2);
    expect(refused.err).toMatch(/403[\s\S]*pull-requests: write[\s\S]*workflow_run/);
    Reflect.deleteProperty(process.env, "GITHUB_TOKEN");
    expect((await run("--repo", "o/r", "--pr", "7")).err).toContain("No GITHUB_TOKEN");
  });

  describe("--lines", () => {
    const proven = (id: string, line: number, extra: Partial<Digest["findings"][number]> = {}) => ({
      ...firstFinding(),
      id,
      kind: "proven" as const,
      line,
      testFile: "src/cart.limit.test.js",
      testCode: 'test("at the limit", () => expect(canCheckout(100, 100)).toBe(true));',
      pins: "a total exactly at the limit can check out",
      ...extra,
    });
    const write = (findings: Digest["findings"]): void => {
      writeFileSync(join(dir, "digest.json"), JSON.stringify(digest({ findings })));
    };
    const reviewCalls = () =>
      state.calls.filter(
        (c) =>
          c.url.startsWith("/repos/o/r/pulls/") &&
          c.method !== "GET" &&
          c.url !== "/repos/o/r/pulls/7",
      );

    it("puts each proven gap on its line once, and edits it instead of adding more", async () => {
      write([proven("aaaaaaaaaaa2", 2), firstFinding()]);
      const first = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(first.code).toBe(0);
      expect(first.out).toContain(
        "Line comments: 1 posted, 0 updated, 0 marked as no longer reported.",
      );
      expect(state.review).toHaveLength(1); // the suspected gap gets no line comment
      expect(state.review[0]).toMatchObject({
        path: "src/cart.js",
        line: 2,
        side: "RIGHT",
        commit_id: "b".repeat(40),
      });
      expect(state.review[0]?.body).toMatch(/^<!-- mutagate:gap=aaaaaaaaaaa2 -->/);
      expect(state.review[0]?.body).toContain("a total exactly at the limit can check out");
      expect(state.review[0]?.body).toContain(
        "<summary>The test (<code>src/cart.limit.test.js</code>)</summary>",
      );

      state.calls = [];
      const again = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(again.out).toContain(
        "Line comments: 0 posted, 0 updated, 0 marked as no longer reported.",
      );
      expect(reviewCalls()).toEqual([]);
      expect(state.review).toHaveLength(1);

      write([proven("aaaaaaaaaaa2", 2, { pins: "a total at the limit is refused" })]);
      const changed = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(changed.out).toContain("0 posted, 1 updated");
      expect(state.review[0]?.body).toContain("a total at the limit is refused");
    });

    it("marks a gap that is no longer reported once, and restores it if it comes back", async () => {
      write([proven("aaaaaaaaaaa2", 2)]);
      await run("--repo", "o/r", "--pr", "7", "--lines");
      write([]);
      const gone = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(gone.out).toContain("1 marked as no longer reported");
      expect(state.review[0]?.body).toContain(
        "**No longer reported** at commit <code>bbbbbbbbbbbb</code>",
      );
      expect(state.review[0]?.body).toMatch(/^<!-- mutagate:gap=aaaaaaaaaaa2 -->/);
      const still = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(still.out).toContain("0 marked as no longer reported");
      write([proven("aaaaaaaaaaa2", 2)]);
      const back = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(back.out).toContain("0 posted, 1 updated");
      expect(state.review).toHaveLength(1);
      expect(state.review[0]?.body).toContain("**Proven gap:**");
    });

    it("never edits a person's comment, reports a refused line and goes on, and does nothing without --lines", async () => {
      state.review.push({
        id: 1,
        body: "<!-- mutagate:gap=aaaaaaaaaaa2 --> I disagree with this one",
        path: "src/cart.js",
        line: 2,
        commit_id: "b".repeat(40),
        side: "RIGHT",
        user: { login: "someone", type: "User" },
      });
      write([proven("aaaaaaaaaaa2", 2), proven("aaaaaaaaaaa3", 900)]);
      const r = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(r.code).toBe(0);
      expect(r.err).toContain("Line comment for src/cart.js:900 not posted");
      expect(state.review[0]?.body).toBe(
        "<!-- mutagate:gap=aaaaaaaaaaa2 --> I disagree with this one",
      );
      expect(state.review).toHaveLength(2);
      expect(r.out).toContain("1 posted");

      state.calls = [];
      await run("--repo", "o/r", "--pr", "7");
      expect(state.calls.some((c) => c.url.startsWith("/repos/o/r/pulls/7/comments"))).toBe(false);
    });

    it("finds its line comment past a full first page of 100, and not past an empty one", async () => {
      // Exactly 100 on page 1: a reader that stops at a page of 100 (or reads 101 per page)
      // would miss the comment on page 2 and post a duplicate.
      for (let i = 0; i < 100; i++)
        state.review.push({
          id: 1000 + i,
          body: "chat",
          path: "src/cart.js",
          line: 1,
          commit_id: "b".repeat(40),
          side: "RIGHT",
          user: { login: "u", type: "User" },
        });
      write([proven("aaaaaaaaaaa2", 2)]);
      await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(state.review).toHaveLength(101);
      const again = await run("--repo", "o/r", "--pr", "7", "--lines");
      expect(again.out).toContain("0 posted, 0 updated");
      expect(state.review).toHaveLength(101);
      // Pages are read until one comes back short, and no further.
      const pages = state.calls
        .filter((c) => c.method === "GET" && c.url.startsWith("/repos/o/r/pulls/7/comments"))
        .map((c) => new URL(c.url, "http://x").searchParams.get("page"));
      expect(pages.slice(-2)).toEqual(["1", "2"]);
    });

    it("escapes what a digest says, since a fork's run may have written it", async () => {
      write([
        proven("aaaaaaaaaaa2", 2, {
          changes: "`>` becomes <img src=x onerror=alert(1)> @someone",
          pins: "</details><script>x</script>",
          testFile: "a<b>.test.js",
          testCode: "```\n</details>\n",
        }),
      ]);
      await run("--repo", "o/r", "--pr", "7", "--lines");
      const body = state.review[0]?.body ?? "";
      expect(body).not.toContain("<img");
      expect(body).not.toContain("<script>");
      expect(body).not.toContain("a<b>");
      expect(body).not.toMatch(/(^|\s)@someone/);
      // Inside a fence longer than any backtick run in the code, `</details>` is plain text.
      expect(body).toContain("````js\n```\n</details>\n````\n\n</details>");
    });
  });
});
