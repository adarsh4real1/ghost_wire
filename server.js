const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const MAX_BODY = 15 * 1024 * 1024;

function defaultState() { return { isLive: true, posts: [] }; }
function loadState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return defaultState();
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return { isLive: parsed.isLive !== false, posts: Array.isArray(parsed.posts) ? parsed.posts : [] };
  } catch (e) {
    console.error('Could not read state file:', e.message);
    return defaultState();
  }
}
function saveState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > MAX_BODY) {
        reject(new Error('Request too large. Maximum is 15MB.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON.')); }
    });
    req.on('error', reject);
  });
}
function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const target = decoded === '/' ? '/index.html' : (decoded.endsWith('/') ? decoded + 'index.html' : decoded);
  const file = path.normalize(path.join(ROOT, target));
  return file.startsWith(ROOT) ? file : null;
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogg': 'video/ogg', '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4'
};

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/health' && req.method === 'GET') {
      return send(res, 200, { ok: true, service: 'ghostwire', storage: 'local-file', time: new Date().toISOString() });
    }
    if (url.pathname === '/api/state' && req.method === 'GET') {
      const state = loadState();
      return send(res, 200, { isLive: state.isLive, posts: state.posts.sort((a,b) => b.createdAt - a.createdAt) });
    }
    if (url.pathname === '/api/posts' && req.method === 'GET') {
      return send(res, 200, loadState().posts.sort((a,b) => b.createdAt - a.createdAt));
    }
    if (url.pathname === '/api/posts' && req.method === 'POST') {
      const data = await readBody(req);
      const title = String(data.title || '').trim();
      const content = String(data.content || '');
      const type = String(data.type || '');
      if (!title || !content) return send(res, 400, { error: 'Title and content are required.' });
      if (!['text','image','audio','video'].includes(type)) return send(res, 400, { error: 'Invalid post type.' });
      if (content.length > 14 * 1024 * 1024) return send(res, 413, { error: 'Transmission is too large.' });
      const state = loadState();
      const post = { id: crypto.randomUUID(), title: title.slice(0,200), type, content, createdAt: Date.now() };
      state.posts.unshift(post);
      saveState(state);
      return send(res, 201, post);
    }
    const match = url.pathname.match(/^\/api\/posts\/([^/]+)$/);
    if (match && req.method === 'PUT') {
      const data = await readBody(req);
      const title = String(data.title || '').trim();
      const content = String(data.content || '');
      if (!title || !content) return send(res, 400, { error: 'Title and content are required.' });
      const state = loadState();
      const post = state.posts.find(p => p.id === match[1]);
      if (!post) return send(res, 404, { error: 'Post not found.' });
      post.title = title.slice(0,200); post.content = content;
      saveState(state); return send(res, 200, post);
    }
    if (match && req.method === 'DELETE') {
      const state = loadState();
      const before = state.posts.length;
      state.posts = state.posts.filter(p => p.id !== match[1]);
      if (state.posts.length === before) return send(res, 404, { error: 'Post not found.' });
      saveState(state); return send(res, 200, { success: true });
    }
    if (url.pathname === '/api/status' && req.method === 'POST') {
      const data = await readBody(req);
      const state = loadState(); state.isLive = Boolean(data.isLive); saveState(state);
      return send(res, 200, { success: true, isLive: state.isLive });
    }
    const file = safePath(url.pathname);
    if (!file) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
      fs.createReadStream(file).pipe(res);
    });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: err.message || 'Internal server error.' });
  }
});

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(STATE_FILE)) saveState(defaultState());
server.listen(PORT, HOST, () => console.log(`Ghostwire running on ${HOST}:${PORT} (file storage)`));
