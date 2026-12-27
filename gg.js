// sandbox.js: ghi lại hành vi network/storage của userscript, KHÔNG gọi mạng thật
// usage: node sandbox.js toolmadebyNDH.js
const vm = require('vm');
const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('usage: node sandbox.js <file.js>'); process.exit(1); }
const code = fs.readFileSync(file, 'utf8');

const log = [];
const safe = v => {
  try {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return (s ?? String(v)).slice(0, 500);
  } catch { return String(v).slice(0, 500); }
};
const rec = (kind, data) => log.push({ t: Date.now(), kind, data: safe(data) });

function storage(name) {
  const m = new Map();
  return {
    getItem: k => { rec(`${name}.getItem`, k); return m.has(k) ? m.get(k) : null; },
    setItem: (k, v) => { rec(`${name}.setItem`, { k, v }); m.set(String(k), String(v)); },
    removeItem: k => { rec(`${name}.removeItem`, k); m.delete(k); },
    clear: () => m.clear(),
    key: i => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

// proxy ghi lại mọi truy cập thuộc tính và lệnh gọi, trả về stub tiếp
function stub(path) {
  const fn = function (...args) { rec(`${path}()`, args); return stub(`${path}()`); };
  return new Proxy(fn, {
    get(_, p) {
      if (typeof p === 'symbol' || p === 'then') return undefined;
      if (p === 'toString' || p === 'valueOf') return () => '';
      rec(`${path}.${p}`, 'get');
      return stub(`${path}.${p}`);
    },
    set(_, p, v) { rec(`${path}.${String(p)} =`, v); return true; },
    apply(_, __, args) { return fn(...args); },
  });
}

const GM_xmlhttpRequest = opts => {
  rec('GM_xmlhttpRequest', opts);
  setImmediate(() => opts?.onerror?.({ status: 0, finalUrl: '', responseText: '', error: 'sandbox-blocked' }));
};
const fetch = (url, init) => {
  rec('fetch', { url: String(url), init });
  return new Promise(() => {}); // không bao giờ resolve, tránh unhandled rejection
};

const sandbox = {
  console: { log() {}, error() {}, warn() {} },
  setTimeout, clearTimeout, setInterval, clearInterval, setImmediate,
  atob: globalThis.atob, btoa: globalThis.btoa,
  TextDecoder, TextEncoder, AbortController,
  localStorage: storage('localStorage'),
  sessionStorage: storage('sessionStorage'),
  GM_xmlhttpRequest, fetch,
  XMLHttpRequest: function () { return stub('XMLHttpRequest'); },
  WebSocket: function () { return stub('WebSocket'); },
  MutationObserver: function () { return stub('MutationObserver'); },
  document: stub('document'),
  navigator: stub('navigator'),
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.unsafeWindow = sandbox;

vm.createContext(sandbox);
try {
  vm.runInContext(code, sandbox, { filename: file, timeout: 10000 });
} catch (e) {
  rec('THROW', String(e && e.message));
}

// chờ 5s cho các callback bất đồng bộ rồi ghi log
setTimeout(() => {
  fs.writeFileSync('sandbox_log.json', JSON.stringify(log, null, 2));
  const counts = {};
  for (const l of log) counts[l.kind] = (counts[l.kind] || 0) + 1;
  console.log('calls by kind:', counts);
  const net = log.filter(l => /GM_xmlhttpRequest|fetch|WebSocket|sendBeacon|XMLHttpRequest/.test(l.kind));
  console.log(`network calls: ${net.length}`);
  net.forEach(n => console.log(n.data));
  process.exit(0);
}, 5000);
