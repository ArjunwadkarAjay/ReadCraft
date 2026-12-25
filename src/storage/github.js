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

function toBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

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

    bookFolder: (slug) => `${folder.replace(/\/$/, "")}/${slug}`,
  };
}
