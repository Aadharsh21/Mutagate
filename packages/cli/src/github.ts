/**
 * The few GitHub REST calls `mutagate comment` needs: read a pull request, list its
 * comments, create or update one, and the same for review comments on lines (`--lines`;
 * docs.github.com "REST API endpoints for pull request review comments", read 2026-12-22). Plain fetch, no SDK, so the published package stays small.
 * Endpoints and headers checked against docs.github.com on 2026-12-04 (research log Q15).
 */

export const API_VERSION = "2026-03-10";

export class GitHubError extends Error {
  override name = "GitHubError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type IssueComment = { id: number; body?: string; user?: { login?: string; type?: string } };

export class GitHub {
  constructor(
    private readonly token: string,
    private readonly api = "https://api.github.com",
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchFn(`${this.api.replace(/\/$/, "")}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": API_VERSION,
        "User-Agent": "mutagate",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 300);
      try {
        msg = (JSON.parse(text) as { message?: string }).message ?? msg;
      } catch {
        // not JSON: keep the text
      }
      throw new GitHubError(`${method} ${path} answered ${String(res.status)}: ${msg}`, res.status);
    }
    return text ? (JSON.parse(text) as unknown) : null;
  }

  async pullHeadSha(repo: string, pr: number): Promise<string> {
    const p = (await this.call("GET", `/repos/${repo}/pulls/${String(pr)}`)) as {
      head?: { sha?: string };
    };
    return p.head?.sha ?? "";
  }

  async comments(repo: string, pr: number): Promise<IssueComment[]> {
    const all: IssueComment[] = [];
    // 100 per page is the maximum; 30 pages is far past any real pull request.
    for (let page = 1; page <= 30; page++) {
      const batch = (await this.call(
        "GET",
        `/repos/${repo}/issues/${String(pr)}/comments?per_page=100&page=${String(page)}`,
      )) as IssueComment[];
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  async createComment(repo: string, pr: number, body: string): Promise<number> {
    const c = (await this.call("POST", `/repos/${repo}/issues/${String(pr)}/comments`, {
      body,
    })) as IssueComment;
    return c.id;
  }

  async updateComment(repo: string, id: number, body: string): Promise<void> {
    await this.call("PATCH", `/repos/${repo}/issues/comments/${String(id)}`, { body });
  }

  /** Review comments on the pull request's diff (GET /repos/{o}/{r}/pulls/{n}/comments). */
  async reviewComments(repo: string, pr: number): Promise<IssueComment[]> {
    const all: IssueComment[] = [];
    for (let page = 1; page <= 30; page++) {
      const batch = (await this.call(
        "GET",
        `/repos/${repo}/pulls/${String(pr)}/comments?per_page=100&page=${String(page)}`,
      )) as IssueComment[];
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  /** A comment on one line of the new side of the diff, at `commit`. */
  async createReviewComment(
    repo: string,
    pr: number,
    c: { body: string; commit: string; path: string; line: number },
  ): Promise<number> {
    const r = (await this.call("POST", `/repos/${repo}/pulls/${String(pr)}/comments`, {
      body: c.body,
      commit_id: c.commit,
      path: c.path,
      line: c.line,
      side: "RIGHT",
    })) as IssueComment;
    return r.id;
  }

  async updateReviewComment(repo: string, id: number, body: string): Promise<void> {
    await this.call("PATCH", `/repos/${repo}/pulls/comments/${String(id)}`, { body });
  }
}
