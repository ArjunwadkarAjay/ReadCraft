// GitHub as a library + sync target. Public repos can be read without a token;
// writing (knowledge, translations, uploads) needs a fine-grained token with
// "Contents: read and write" on that one repo.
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

import { bytesToBase64 as toBase64 } from "./local.js";

export function createGitHubStore({ repo, branch = "main", token = "", folder = "readcraft" }) {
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
      return tree.filter((t) => t.type === "blob" && /\.pdf$/i.test(t.path)).map((t) => ({ path: t.path, size: t.size }));
    },

    async readFile(path) {
      // Raw endpoint handles files larger than the contents API's 1 MB limit.
      const res = await call(`${base}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`, {
        headers: { Accept: "application/vnd.github.raw" },
      });
      return new Uint8Array(await res.arrayBuffer());
    },

    async writeFile(path, content, message) {
      if (!token) throw new Error("Add a GitHub token in Settings → Storage to save to the repo.");
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
      const body = { message, content: toBase64(bytes), branch, sha: await sha(path) };
      await call(`${base}/contents/${encodePath(path)}`, { method: "PUT", body: JSON.stringify(body) });
    },

    // Write many files as ONE commit (Git Data API). `files`: [{ path, content }], paths relative to `folder`.
    async commitTree(files, message) {
      if (!token) throw new Error("Add a GitHub token in Settings → Storage to sync.");
      const prefix = folder.replace(/^\/|\/$/g, "");
      const json = (r) => r.json();
      const post = (url, body) => call(url, { method: "POST", body: JSON.stringify(body) }).then(json);
      const ref = await call(`${base}/git/ref/heads/${encodeURIComponent(branch)}`).then(json);
      const parent = await call(`${base}/git/commits/${ref.object.sha}`).then(json);
      const tree = [];
      for (const f of files) {
        const bytes = typeof f.content === "string" ? new TextEncoder().encode(f.content) : f.content;
        const blob = await post(`${base}/git/blobs`, { content: toBase64(bytes), encoding: "base64" });
        tree.push({ path: `${prefix}/${f.path}`, mode: "100644", type: "blob", sha: blob.sha });
      }
      const newTree = await post(`${base}/git/trees`, { base_tree: parent.tree.sha, tree });
      if (newTree.sha === parent.tree.sha) return { changed: false };
      const commit = await post(`${base}/git/commits`, { message, tree: newTree.sha, parents: [ref.object.sha] });
      await call(`${base}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
      return { changed: true, url: `https://github.com/${owner}/${name}/tree/${branch}/${prefix}` };
    },
  };
}
