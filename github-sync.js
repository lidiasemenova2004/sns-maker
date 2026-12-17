// Минимальный клиент GitHub Contents API.
// Токен передаётся в конструкторе и никогда не сохраняется в репозитории.

export class GitHubClient {
  constructor({ owner, repo, branch = 'main', path = 'data/fanfic.json', token }) {
    this.owner = owner;
    this.repo = repo;
    this.branch = branch;
    this.path = path;
    this.token = token;
  }

  async _request(method, url, body) {
    const headers = {
      'Authorization': `Bearer ${this.token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text }; }
    if (!res.ok) {
      const err = new Error(data.message || `GitHub API ${res.status}`);
      err.status = res.status;
      err.body = data;
      throw err;
    }
    return data;
  }

  async testConnection() {
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}`;
    return this._request('GET', url);
  }

  // Возвращает { dump, sha }. Если файла нет — { dump: null, sha: null }.
  async readFile() {
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${this.path}?ref=${this.branch}`;
    try {
      const data = await this._request('GET', url);
      const content = decodeBase64UTF8(data.content);
      return { dump: JSON.parse(content), sha: data.sha };
    } catch (e) {
      if (e.status === 404) return { dump: null, sha: null };
      throw e;
    }
  }

  // sha: null — создать файл; строка — обновить.
  async writeFile(dump, sha, message = 'sync') {
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${this.path}`;
    const body = {
      message,
      content: encodeBase64UTF8(JSON.stringify(dump, null, 2)),
      branch: this.branch,
    };
    if (sha) body.sha = sha;
    return this._request('PUT', url, body);
  }
}

// btoa/atob не умеют UTF-8 — делаем через TextEncoder/TextDecoder.
function encodeBase64UTF8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function decodeBase64UTF8(b64) {
  const binary = atob(b64.replace(/\n/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}