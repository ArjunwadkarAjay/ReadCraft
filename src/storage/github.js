import { BOOK_RE } from "../formats/types.js";
// Browse a GitHub repository for PDFs to add (Add → GitHub). Public repos need no
// token; the connected account's token also opens its private repos. Saving the
// library to GitHub is done by remote/github.js.
const API = "https://api.github.com";

function parseRepo(input) {
  const m = input.trim().replace(/\.git$/, "").match(/(?:github\.com\/)?([\w.-]+)\/([\w.-]+)/);
  if (!m) throw new Error("Use owner/repo or a github.com URL");
  return { owner: m[1], repo: m[2] };
}

function headers(token) {
  const h = { Accept: "application/vnd.github+json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

export function createGitHubStore({ repo, branch = "main", token = "" }) {
  const { owner, repo: name } = parseRepo(repo);
  const base = `${API}/repos/${owner}/${name}`;

  async function call(url, init = {}) {
    const res = await fetch(url, { ...init, headers: { ...headers(token), ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.json().catch(() => ({}))).message || res.statusText}`);
    return res;
  }

  async function sha(path) {
    const res = await fetch(`${base}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`, { headers: headers(token) });
    return res.ok ? (await res.json()).sha : undefined;
  }

  return {
    label: `${owner}/${name}@${branch}`,

    async listDocuments() {
      const res = await call(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      const { tree } = await res.json();
      return tree.filter((t) => t.type === "blob" && BOOK_RE.test(t.path)).map((t) => ({ path: t.path, size: t.size }));
    },

    async readFile(path) {
      // Raw endpoint handles files larger than the contents API's 1 MB limit.
      const res = await call(`${base}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`, {
        headers: { Accept: "application/vnd.github.raw" },
      });
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
