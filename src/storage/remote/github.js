// GitHub repository as the library's connected storage. Every save is one commit
// that touches only the files that changed under the readcraft/ folder.
import { bytesToBase64 } from "../local.js";

const API = "https://api.github.com";
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");

export class GitHubError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function gh(token, path, init = {}) {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new GitHubError(res.status, `GitHub ${res.status}: ${body.message || res.statusText}`);
  }
  return res;
}
const json = (r) => r.json();

export const githubUser = (token) => gh(token, "/user").then(json);

// Repositories this account can write to, most recently updated first.
export async function listWritableRepos(token) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await gh(token, `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`).then(json);
    out.push(...batch.filter((r) => r.permissions?.push !== false));
    if (batch.length < 100) break;
  }
  return out.map((r) => ({ fullName: r.full_name, private: r.private, defaultBranch: r.default_branch || "main", updatedAt: r.updated_at }));
}

// New private repo with a first commit, so it has a branch to write to.
export async function createRepo(token, name, { description = "My ReadCraft library: books, notes, translations and stories." } = {}) {
  const r = await gh(token, "/user/repos", { method: "POST", body: JSON.stringify({ name, description, private: true, auto_init: true }) }).then(json);
  return { fullName: r.full_name, private: r.private, defaultBranch: r.default_branch || "main" };
}

export function githubRemote({ token, repo, branch = "main", folder = "readcraft" }) {
  const base = `/repos/${repo}`;
  const prefix = folder.replace(/^\/+|\/+$/g, "");
  const full = (p) => (prefix ? `${prefix}/${p}` : p);
  let shas = new Map(); // relative path -> blob sha, from the last list()

  async function head() {
    try {
      const ref = await gh(token, `${base}/git/ref/heads/${encodeURIComponent(branch)}`).then(json);
      return ref.object.sha;
    } catch (e) {
      // An empty repository has no branch yet: create it with a README.
      if (e.status !== 409 && e.status !== 404) throw e;
      const readme = `# ReadCraft library\n\nThis repository is kept by [ReadCraft](https://arjunwadkarajay.github.io/ReadCraft/). Your books, notes, translations and stories are in \`${prefix || "."}/\`.\n`;
      await gh(token, `${base}/contents/README.md`, { method: "PUT", body: JSON.stringify({ message: "Start ReadCraft library", content: bytesToBase64(new TextEncoder().encode(readme)), branch }) });
      return head();
    }
  }

  return {
    kind: "github",
    label: `${repo}${branch === "main" ? "" : `@${branch}`}`,
    webUrl: (path = "") => `https://github.com/${repo}/tree/${encodeURIComponent(branch)}/${enc(full(path))}`.replace(/\/$/, ""),

    async list() {
      let tree;
      try {
        tree = await gh(token, `${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`).then(json);
      } catch (e) {
        if (e.status === 409 || e.status === 404) return { files: [], dirs: [] }; // empty repo
        throw e;
      }
      shas = new Map();
      const files = [];
      const dirs = [];
      const pre = prefix ? `${prefix}/` : "";
      for (const t of tree.tree) {
        if (!t.path.startsWith(pre)) continue;
        const path = t.path.slice(pre.length);
        if (t.type === "blob") {
          files.push({ path, size: t.size, rev: t.sha });
          shas.set(path, t.sha);
        } else if (t.type === "tree") dirs.push({ path });
      }
      return { files, dirs, truncated: Boolean(tree.truncated) };
    },

    async read(path) {
      // The raw media type serves files up to 100 MB (the JSON API stops at 1 MB).
      const res = await gh(token, `${base}/contents/${enc(full(path))}?ref=${encodeURIComponent(branch)}`, { headers: { Accept: "application/vnd.github.raw" } });
      return new Uint8Array(await res.arrayBuffer());
    },

    // One commit: put [{path, content, mime}], del [path], move [{from, to}].
    async apply({ put = [], del = [], move = [] }, message) {
      if (!put.length && !del.length && !move.length) return { changed: false };
      const tree = [];
      for (const f of put) {
        const bytes = typeof f.content === "string" ? new TextEncoder().encode(f.content) : f.content;
        const blob = await gh(token, `${base}/git/blobs`, { method: "POST", body: JSON.stringify({ content: bytesToBase64(bytes), encoding: "base64" }) }).then(json);
        tree.push({ path: full(f.path), mode: "100644", type: "blob", sha: blob.sha });
      }
      // A move reuses the blob that is already in the repo: nothing is uploaded again.
      for (const m of move) {
        const sha = shas.get(m.from);
        if (!sha) throw new Error(`GitHub: ${m.from} is not in the repo any more`);
        tree.push({ path: full(m.to), mode: "100644", type: "blob", sha });
        tree.push({ path: full(m.from), mode: "100644", type: "blob", sha: null });
      }
      for (const p of del) tree.push({ path: full(p), mode: "100644", type: "blob", sha: null });

      for (let attempt = 0; ; attempt++) {
        const parent = await head();
        const commit = await gh(token, `${base}/git/commits/${parent}`).then(json);
        const newTree = await gh(token, `${base}/git/trees`, { method: "POST", body: JSON.stringify({ base_tree: commit.tree.sha, tree }) }).then(json);
        if (newTree.sha === commit.tree.sha) return { changed: false };
        const next = await gh(token, `${base}/git/commits`, { method: "POST", body: JSON.stringify({ message, tree: newTree.sha, parents: [parent] }) }).then(json);
        try {
          await gh(token, `${base}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "PATCH", body: JSON.stringify({ sha: next.sha }) });
          for (const f of put) shas.delete(f.path);
          return { changed: true, commit: next.sha };
        } catch (e) {
          // Someone else committed meanwhile: rebuild on top of their commit once.
          if (e.status !== 422 || attempt > 0) throw e;
        }
      }
    },
  };
}
