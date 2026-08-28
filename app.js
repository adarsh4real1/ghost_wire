async function api(url, options = {}) {
  const opts = { ...options, headers: { ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {}) } };
  const res = await fetch(url, opts);
  let data = null; try { data = await res.json(); } catch (_) {}
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}
async function fetchState(){ return api('/api/state'); }
async function setSiteLive(isLive){ return api('/api/status',{method:'POST',body:JSON.stringify({isLive})}); }
function formatDate(ts){ return new Date(ts).toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}); }
function escapeHtml(str){ const d=document.createElement('div'); d.textContent=str ?? ''; return d.innerHTML; }
async function sha256Hex(message){ const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(message)); return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join(''); }
