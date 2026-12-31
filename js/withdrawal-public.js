const cfg = { ...window.CUBICA_CONFIG, ...window.CUBICA_WITHDRAWAL_CONFIG };
const attempts = window.cubicaWithdrawalAttempts;
const storageKey = 'cubica.withdrawal.attempt.v1';
// Broadcast invalidations only. The marker and its secret never leave IndexedDB here.
let channel;
try { channel = new BroadcastChannel('cubica-withdrawal-changes'); } catch {}
const storageMessage = 'No pudimos acceder al seguimiento en este navegador. Podés enviar la solicitud por el correo alternativo. Conservá la constancia si ya la recibiste.';
const byId = id => document.getElementById(id);
const form = byId('withdrawal-form'), receipt = byId('wd-receipt');
const setStatus = message => { byId('wd-status').textContent = message; };
const fragment = new URLSearchParams(location.hash.slice(1));
const verification = { id: fragment.get('id'), token: fragment.get('verify') };
history.replaceState(null, '', location.pathname);
let pending = null, shownMarker = null, confirmed = false, acknowledged = null, busy = false, view = 0;
const readMarker = () => attempts.read(storageKey);
const isCurrent = async (ticket, marker) => (await readMarker()) === marker && ticket === view;

function parseMarker(value) {
  const result = JSON.parse(value);
  if (!result || !/^[a-f0-9-]{36}$/i.test(result.id) || !/^[a-f0-9]{64}$/.test(result.access)) throw Error('invalid_marker');
  return result;
}
function createMarker() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const access = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return JSON.stringify({ id: crypto.randomUUID(), access });
}
async function call(body) {
  const response = await fetch(cfg.supabaseUrl + '/functions/v1/withdrawal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('unconfirmed');
  return (await response.json()).receipt;
}
function clearView(message) {
  view++;
  confirmed = false; pending = null; shownMarker = null; acknowledged = null;
  receipt.hidden = true; receipt.textContent = ''; form.reset(); form.hidden = false;
  for (const id of ['copy', 'download', 'new-request', 'forget', 'verification']) byId(id).hidden = true;
  setStatus(message);
}
function paint(data, marker) {
  confirmed = true; pending = null; shownMarker = marker; receipt.hidden = false;
  const date = new Date(data.received_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
  // The submitter may be a different person than the owner of the email address.
  // A tracking credential only permits this receipt, even AFTER verification.
  receipt.textContent = 'CONSTANCIA DE RECEPCIÓN · CÚBICA 3D\nCódigo: ' + data.code + '\nFecha original (Argentina): ' + date;
  for (const id of ['copy', 'download', 'forget']) byId(id).hidden = false;
  byId('new-request').hidden = !marker;
  form.reset(); form.hidden = true;
  setStatus('Solicitud recibida. Conservá esta constancia. Si compartís el dispositivo, podés eliminar el acceso local.');
}
async function run(fn) {
  if (busy) return;
  busy = true;
  const ticket = view;
  document.querySelectorAll('button:not(#forget)').forEach(button => button.disabled = true);
  try { await fn(ticket); }
  catch (error) {
    if (ticket !== view) return;
    if (error.message === 'unconfirmed' || error.name === 'TimeoutError' || error.name === 'TypeError') {
      setStatus(verification.token
        ? 'No pudimos confirmar la verificación. Escribinos por el canal alternativo indicando tu código.'
        : 'No pudimos confirmar el resultado. Consultá el intento existente antes de reintentar. También podés usar el correo alternativo.');
    } else {
      setStatus(storageMessage);
    }
  } finally {
    busy = false;
    document.querySelectorAll('button:not(#forget)').forEach(button => button.disabled = false);
  }
}
async function lookup(marker, ticket) {
  const result = await call({ ...parseMarker(marker), action: 'lookup' });
  if (!await isCurrent(ticket, marker)) return;
  if (result) paint(result, marker);
  else {
    acknowledged = marker;
    setStatus('Todavía no hay recepción confirmada. Una solicitud demorada podría registrarse. Para reintentar, enviá los mismos datos con esta identidad.');
  }
}
form.onsubmit = event => {
  event.preventDefault();
  run(async ticket => {
    if (confirmed) return;
    const expected = shownMarker;
    let created = false;
    const marker = await attempts.update(storageKey, value => {
      if (ticket !== view || (expected && expected !== value)) throw Error('stale_view');
      if (value) return value;
      created = true; return createMarker();
    });
    if (created) channel?.postMessage(null);
    if (!await isCurrent(ticket, marker)) return;
    shownMarker = marker;
    byId('forget').hidden = false;
    if (!created && pending?.id !== parseMarker(marker).id && acknowledged !== marker) {
      await lookup(marker, ticket);
      return;
    }
    const fields = new FormData(form);
    pending ??= { ...parseMarker(marker), action: 'receive', email: fields.get('email'), order: fields.get('order'), description: fields.get('description'), website: fields.get('website') };
    setStatus('Enviando solicitud…');
    const result = await call(pending);
    if (await isCurrent(ticket, marker)) paint(result, marker);
  });
};
byId('recover').onclick = () => run(async ticket => {
  const marker = await readMarker();
  if (ticket !== view) return;
  if (!marker) { setStatus('No hay un intento guardado en este navegador.'); return; }
  shownMarker = marker; byId('forget').hidden = false;
  await lookup(marker, ticket);
});
byId('copy').onclick = () => run(async ticket => {
  await navigator.clipboard.writeText(receipt.textContent);
  if (ticket === view) setStatus('Constancia copiada.');
});
byId('download').onclick = () => {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([receipt.textContent], { type: 'text/plain;charset=utf-8' }));
  a.href = url; a.download = 'constancia-cubica.txt'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function discardLocal(independent) {
  if (independent && !confirmed) return;
  const expected = shownMarker;
  const prompt = independent
    ? '¿Iniciar otra solicitud independiente? Guardá la constancia anterior. Se quitará su acceso de este navegador.'
    : '¿Quitar el acceso local de este navegador y sus pestañas? La solicitud seguirá registrada. Guardá la constancia si necesitás el código.';
  if (!confirm(prompt)) return;
  // Invalidate in-flight responses immediately. Do not announce deletion before commit.
  clearView('');
  verification.token = null;
  try {
    if (expected) {
      await attempts.removeIf(storageKey, expected);
      channel?.postMessage(null);
    }
    setStatus(independent ? 'Ahora podés preparar otra solicitud.' : 'Se quitó el acceso local. La solicitud recibida sigue registrada.');
  } catch {
    setStatus('No pudimos confirmar la limpieza de este navegador. Borrá los datos de este sitio desde la configuración del navegador.');
  }
}
byId('new-request').onclick = () => discardLocal(true);
byId('forget').onclick = () => discardLocal(false);
async function syncMarker() {
  if (verification.token) return;
  const ticket = view;
  try {
    const marker = await readMarker();
    if (ticket !== view) return;
    if (shownMarker && shownMarker !== marker) {
      clearView('El acceso local cambió en otra pestaña. La recepción registrada sigue vigente.');
    }
    if (marker && !shownMarker && !confirmed && !busy) {
      shownMarker = marker; byId('forget').hidden = false;
      setStatus('Hay un intento en este navegador. Consultá su resultado antes de volver a enviar.');
    }
  } catch {
    if (ticket === view) clearView(storageMessage);
  }
}
if (channel) channel.onmessage = syncMarker;
window.addEventListener('pageshow', event => { if (event.persisted) syncMarker(); });
window.addEventListener('focus', syncMarker);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncMarker(); });
if (verification.token) {
  form.hidden = true; byId('verification').hidden = false;
  byId('verify').onclick = () => run(async ticket => {
    const result = await call({ action: 'verify', id: verification.id, verification: verification.token });
    if (ticket !== view) return;
    verification.token = null; byId('verification').hidden = true;
    let relatedMarker = null;
    try { const saved = await readMarker(); if (saved && parseMarker(saved).id === verification.id) relatedMarker = saved; } catch {}
    if (ticket !== view) return;
    paint(result, relatedMarker);
    setStatus('Correo verificado. La fecha de recepción original se conserva.');
  });
} else {
  syncMarker();
}
const contact = cfg.withdrawalContact;
if (typeof contact === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
  const link = document.createElement('a'); link.href = 'mailto:' + contact; link.textContent = contact;
  byId('wd-alternative').replaceChildren('Podés enviar tu solicitud a ', link, '. Conservá una copia del mensaje.');
}
if (cfg.withdrawalHours && cfg.withdrawalResponsible) byId('wd-hours').textContent = 'Atención: ' + cfg.withdrawalHours + '. Área responsable: ' + cfg.withdrawalResponsible + '.';
window.addEventListener('hashchange', () => { if (new URLSearchParams(location.hash.slice(1)).has('verify')) location.reload(); });
