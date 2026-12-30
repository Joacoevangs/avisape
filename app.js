{
const N = Nucleo;
const $app = document.getElementById('app');
const CLAVE = 'avisape-web';
const MAX = 3000;

// ---------- Estado guardado en este navegador ----------
const vacio = () => ({ codigo: null, hist: [], vistos: [], ultimo: 0, voz: true, pantalla: false, llave: null, falsos: 0 });
let st = vacio();
try {
  const g = JSON.parse(localStorage.getItem(CLAVE) || 'null');
  if (g) st = Object.assign(vacio(), g);
} catch (e) {}
const guardar = () => { try { localStorage.setItem(CLAVE, JSON.stringify(st)); } catch (e) {} };

let vista = location.hash === '#resumen' ? 'resumen' : 'inicio';
let estado = 'Conectando';
let cola = Promise.resolve(); // un mensaje a la vez, en orden de llegada
let topic = null, key = null, es = null, wake = null, ultimoNuevo = 0;

const e = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n) => `${n} pago${n === 1 ? '' : 's'}`;
const fHoy = () => new Date().toLocaleDateString('es-PE', { day: 'numeric', month: 'long' });
const horaCorta = (ms) => N.mismoDia(ms) ? N.hora(ms) : `${N.fecha(ms).slice(0, 5)} ${N.hora(ms)}`;
const hace = (ms) => { const m = Math.floor((Date.now() - ms) / 60000); return m < 1 ? 'hace instantes' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h` : horaCorta(ms); };
function iniciales(y) {
  if (y.prueba) return '✓';
  if (!(y.monto > 0)) return '!';
  if (y.nombre === 'Pago recibido') return 'S/';
  const p = y.nombre.split(/[\s.]+/).filter((w) => /^\p{L}/u.test(w));
  return p.length ? p.slice(0, 2).map((w) => w[0].toUpperCase()).join('') : 'S/';
}
const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------- Pantallas ----------
const MARCA = '<div class="marca"><img src="icon-192.png" alt="">AVISAPE</div>';
const LEGAL = '<div class="legal">App independiente. No pertenece a Yape, Plin ni a ningún banco. Antes de entregar un producto, confirma el pago en tu app de Yape o Plin.<br><a href="privacidad.html">Política de privacidad</a></div>';
function filaPago(y, nuevo) {
  const meta = horaCorta(y.hora) + (y.prueba ? ' · no suma al total' : ' · ' + N.medio(y)) + (y.codigo ? ` · cód. ${e(y.codigo)}` : '') + (!(y.monto > 0) && y.raw ? `<br>${e(y.raw)}` : '');
  return `<div class="tarjeta yapeo${nuevo ? ' nuevo' : ''}"><div class="av" aria-hidden="true">${e(iniciales(y))}</div>
    <div style="flex:1"><div class="nom">${e(y.nombre)}</div><div class="meta">${meta}</div></div>
    <div class="m"${y.monto > 0 ? '' : ' style="color:var(--gris)"'}>${y.prueba ? 'prueba' : y.monto > 0 ? N.soles(y.monto) : 'aviso'}</div></div>`;
}

function pantallaVincular() {
  $app.innerHTML = `
  <header><div class="fila"><div>${MARCA}<div class="sub">Conecta este celular</div></div></div>
    <div class="suave" style="font-size:15px">Pega el código que aparece en AVISAPE, en el celular emisor del negocio.</div></header>
  <form class="tarjeta" style="margin-top:18px" id="fv">
    <label for="codigo" style="font-weight:700;font-size:15px">Código para vincular</label>
    <input class="txt" id="codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">
    <div class="err" id="err" role="alert"></div>
    <button class="btn" type="submit">Vincular</button>
  </form>
  <div class="tarjeta"><p class="nota" style="margin:0">Esta versión web avisa mientras la página está abierta en pantalla. Ideal para dejarla en el mostrador.</p></div>${LEGAL}`;
  document.getElementById('fv').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = document.getElementById('codigo').value;
    if (!N.esValido(v)) { document.getElementById('err').textContent = 'El código debe tener 20 letras y números.'; return; }
    Object.assign(st, { codigo: N.formatear(v), ultimo: 0, llave: null, falsos: 0 }); guardar();
    desbloquearAudio();
    await conectar();
    dibujar();
  });
}

function pantallaInicio() {
  const hoy = st.hist.filter((y) => y.monto > 0 && !y.prueba && N.mismoDia(y.hora));
  const total = hoy.reduce((a, y) => a + y.monto, 0);
  const ult = hoy.reduce((a, y) => (!a || y.hora > a.hora ? y : a), null);
  const ok = estado === 'Conectado';
  const tip = esIOS && !instalada ? `<div class="aviso"><b>Úsala como app:</b> toca Compartir en Safari y luego "Agregar a inicio". Se abrirá a pantalla completa con su propio ícono.</div>` : '';
  const espera = !st.llave ? '<div class="aviso"><b>Esperando al celular emisor.</b> Abre AVISAPE en el emisor y toca "Enviar una prueba". Si no llega nada en un minuto, revisa que el código esté bien escrito.</div>' : '';
  const alerta = st.falsos ? `<div class="aviso peligroso"><b>${st.falsos === 1 ? 'Se bloqueó 1 aviso falso' : `Se bloquearon ${st.falsos} avisos falsos`}.</b> Alguien con tu código intentó enviar pagos que no salieron del celular emisor. No se sumaron. Te conviene generar un código nuevo en el emisor.</div>` : '';
  $app.innerHTML = `
  <header>
    <div class="fila">${MARCA}
      <div class="pill" role="status"><span class="punto" style="background:${ok ? 'var(--menta)' : 'var(--naranja)'}"></span>${ok ? 'Conectado' : 'Reconectando'}</div></div>
    <div><div class="suave">Hoy, ${e(fHoy())}</div><div class="total">${N.soles(total)}</div>
      <div class="suave">${plural(hoy.length)}${ult ? ' · último ' + hace(ult.hora) : ''}</div></div>
    <div class="cajas"><div class="caja"><small>Promedio</small><b>${N.soles(hoy.length ? total / hoy.length : 0)}</b></div>
      <div class="caja"><small>Más alto</small><b>${N.soles(hoy.reduce((a, y) => Math.max(a, y.monto), 0))}</b></div></div>
  </header>
  ${alerta}${espera}${tip}
  <div class="seccion"><h2>Últimos pagos</h2><button class="link" id="irResumen">Resumen</button></div>
  ${st.hist.length ? st.hist.slice(0, 60).map((y) => filaPago(y, y.hora === ultimoNuevo)).join('') : '<div class="tarjeta vacio">Todavía no llegan pagos. Cuando llegue uno, aparecerá aquí al instante.</div>'}
  <div class="seccion"><h2>Ajustes</h2></div>
  <div class="tarjeta" style="padding-top:4px;padding-bottom:4px">
    <label class="ajuste"><span>Leer los pagos en voz alta</span><input type="checkbox" class="sw" id="voz" ${st.voz ? 'checked' : ''}></label>
    <label class="ajuste"><span>Mantener la pantalla encendida<small>Para dejarla abierta en el mostrador</small></span><input type="checkbox" class="sw" id="pantalla" ${st.pantalla ? 'checked' : ''}></label>
    <button class="accion" id="probar">Probar la voz</button>
    <button class="accion peligro" id="borrar">Borrar historial de este celular</button>
    <button class="accion peligro" id="desvincular">Desvincular</button>
  </div>
  <div class="tarjeta"><p class="nota" style="margin:0">Avisa mientras esta página está abierta. Si la cierras o bloqueas el celular, al volver recupera los pagos de las últimas 12 horas.</p></div>${LEGAL}`;
  document.getElementById('irResumen').onclick = () => { location.hash = 'resumen'; };
  document.getElementById('voz').onchange = (ev) => { st.voz = ev.target.checked; guardar(); if (st.voz) desbloquearAudio(); };
  document.getElementById('pantalla').onchange = (ev) => { st.pantalla = ev.target.checked; guardar(); pedirPantalla(); };
  document.getElementById('probar').onclick = () => { desbloquearAudio(); hablar('Pago de 25 soles de María López', true); };
  document.getElementById('borrar').onclick = () => { if (confirm('¿Borrar la lista de pagos de este celular?')) { st.hist = []; guardar(); dibujar(); } };
  document.getElementById('desvincular').onclick = () => {
    if (!confirm('Se borrará la vinculación y el historial de este celular. ¿Continuar?')) return;
    if (es) es.close();
    st = vacio(); guardar(); dibujar();
  };
}

function pantallaResumen() {
  const todos = st.hist.filter((y) => y.monto > 0 && !y.prueba);
  const ahora = new Date();
  const lunes = new Date(ahora); lunes.setHours(0, 0, 0, 0); lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7));
  const mes = new Date(ahora.getFullYear(), ahora.getMonth(), 1).getTime();
  const sum = (l) => l.reduce((a, y) => a + y.monto, 0);
  const hoy = todos.filter((y) => N.mismoDia(y.hora)), sem = todos.filter((y) => y.hora >= lunes.getTime()), m = todos.filter((y) => y.hora >= mes);
  const dias = new Map();
  todos.forEach((y) => { const k = N.inicioDia(y.hora); const g = dias.get(k) || []; g.push(y); dias.set(k, g); });
  const orden = [...dias.keys()].sort((a, b) => b - a).slice(0, 31);
  const nombreDia = (k) => N.mismoDia(k) ? 'Hoy' : N.mismoDia(k + 86400000) ? 'Ayer'
    : new Date(k).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/^./, (c) => c.toUpperCase());
  $app.innerHTML = `
  <header><button class="volver" id="volver">‹ Volver</button><h1>Resumen de pagos</h1>
    <div class="cajas tres">
      <div class="caja"><small>Hoy</small><b>${N.soles(sum(hoy))}</b><small>${plural(hoy.length)}</small></div>
      <div class="caja"><small>Semana</small><b>${N.soles(sum(sem))}</b><small>${plural(sem.length)}</small></div>
      <div class="caja"><small>Mes</small><b>${N.soles(sum(m))}</b><small>${plural(m.length)}</small></div></div></header>
  <div class="seccion"><h2>Por día</h2></div>
  ${orden.length ? orden.map((k) => `<div class="tarjeta fila"><div><div style="font-weight:600">${e(nombreDia(k))}</div><div class="meta" style="font-size:13px;color:var(--gris)">${plural(dias.get(k).length)}</div></div><b style="color:var(--tinta)">${N.soles(sum(dias.get(k)))}</b></div>`).join('') : '<div class="tarjeta vacio">Aún no hay pagos para resumir.</div>'}
  <div class="tarjeta" style="margin-top:16px"><div style="font-weight:700">Exportar a Excel</div>
    <p class="nota">Descarga los pagos guardados en este celular, con una hoja de totales por día.</p>
    <button class="btn" id="excel">Exportar a Excel</button></div>`;
  document.getElementById('volver').onclick = () => { history.length > 1 ? history.back() : (location.hash = ''); };
  document.getElementById('excel').onclick = exportarExcel;
}

function dibujar() {
  if (!st.codigo) return pantallaVincular();
  vista === 'resumen' ? pantallaResumen() : pantallaInicio();
}

function exportarExcel() {
  const blob = new Blob(N.excel(st.hist), { type: N.XLSX_MIME });
  const d = new Date();
  const nombre = `Pagos ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- Voz y sonido ----------
let audio = null;
function desbloquearAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  } catch (err) {}
}
function ding() {
  try {
    if (!audio) return;
    const t = audio.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.0001, t + i * 0.14); g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.14 + 0.3);
      o.start(t + i * 0.14); o.stop(t + i * 0.14 + 0.32);
    });
  } catch (err) {}
}
function hablar(txt, forzar) {
  if (!(st.voz || forzar) || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(txt);
  u.lang = 'es-PE';
  const v = speechSynthesis.getVoices().find((x) => x.lang && x.lang.toLowerCase().startsWith('es'));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

async function pedirPantalla() {
  try {
    if (st.pantalla && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
    } else if (!st.pantalla && wake) { await wake.release(); wake = null; }
  } catch (err) {}
}

// ---------- Conexión en tiempo real con ntfy ----------
async function procesar(o) {
  if (!o || (o.event && o.event !== 'message') || !o.id) return;
  if (st.vistos.includes(o.id)) return;
  const codigo = st.codigo;
  const r = await N.abrir(codigo, key, o.message || '', st.llave);
  if (codigo !== st.codigo || st.vistos.includes(o.id)) return; // se desvinculó o ya se procesó
  st.vistos.push(o.id); if (st.vistos.length > 600) st.vistos = st.vistos.slice(-600);
  if (r.tipo === 'falso') { st.falsos++; guardar(); dibujar(); return; }
  if (r.tipo !== 'valido') { guardar(); return; }
  if (r.publica && !st.llave) st.llave = r.publica; // la primera llave auténtica queda fijada
  if (r.datos.h) { if (o.time > st.ultimo) st.ultimo = o.time; guardar(); dibujar(); return; }
  const y = N.pagoDesde(r.datos);
  if (y.id && st.hist.some((x) => x.id === y.id)) return; // mensaje repetido
  st.hist.unshift(y); st.hist.sort((a, b) => b.hora - a.hora); if (st.hist.length > MAX) st.hist.length = MAX;
  if (o.time > st.ultimo) st.ultimo = o.time;
  guardar();
  const reciente = Date.now() / 1000 - (o.time || 0) < 120;
  if (reciente) {
    ultimoNuevo = y.hora;
    ding();
    hablar(y.prueba ? 'Prueba recibida. Todo funciona.' : y.monto > 0 ? `${N.medio(y)} de ${N.montoEnVoz(y.monto)} de ${y.nombre}` : `Llegó un aviso de ${N.medio(y)}`);
  }
  dibujar();
}

async function conectar() {
  if (!st.codigo) return;
  topic = await N.topic(st.codigo);
  key = await N.clave(st.codigo);
  if (es) es.close();
  const since = st.ultimo ? String(st.ultimo) : '12h';
  es = new EventSource(`https://ntfy.sh/${topic}/sse?since=${since}`);
  es.onopen = () => { if (estado !== 'Conectado') { estado = 'Conectado'; dibujar(); } };
  es.onerror = () => { if (estado !== 'Reconectando') { estado = 'Reconectando'; dibujar(); } };
  es.addEventListener('message', (ev) => { cola = cola.then(() => procesar(JSON.parse(ev.data))).catch(() => {}); });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { conectar(); pedirPantalla(); dibujar(); }
});
addEventListener('hashchange', () => { vista = location.hash === '#resumen' ? 'resumen' : 'inicio'; dibujar(); scrollTo(0, 0); });
addEventListener('pointerdown', desbloquearAudio, { once: true });
setInterval(() => { if (vista === 'inicio' && st.codigo && document.visibilityState === 'visible') dibujar(); }, 60000);

dibujar();
conectar();
pedirPantalla();
}
