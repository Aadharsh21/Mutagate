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
const state = { head: "b".repeat(40), comments: [] as Comment[], calls: [] as Call[], status: 200 };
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
});
