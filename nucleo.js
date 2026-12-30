/* AVISAPE web: lógica sin interfaz (cifrado, formato, Excel).
   Usa el mismo código de vinculación y el mismo cifrado que la app de Android. */
const Nucleo = (() => {
  const ALF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const te = new TextEncoder();
  const td = new TextDecoder();

  const normalizar = (c) => String(c).toUpperCase().split('').filter((ch) => ALF.includes(ch)).join('');
  const esValido = (c) => normalizar(c).length === 20;
  const formatear = (c) => normalizar(c).match(/.{1,4}/g).join('-');

  async function sha256(s) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
  }

  async function topic(c) {
    const h = await sha256('topic|' + normalizar(c));
    return 'avisape-' + [...h].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  }

  async function clave(c) {
    return crypto.subtle.importKey('raw', await sha256('clave|' + normalizar(c)), 'AES-GCM', false, ['decrypt']);
  }

  async function descifrar(key, b64) {
    try {
      const bin = atob(String(b64).trim());
      const d = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12), tagLength: 128 }, key, d.slice(12));
      return td.decode(pt);
    } catch (e) {
      return null;
    }
  }

  const deB64 = (t) => Uint8Array.from(atob(String(t).trim()), (ch) => ch.charCodeAt(0));

  /**
   * Abre un mensaje: { tipo: 'valido', datos, publica } | { tipo: 'falso' } | { tipo: 'ilegible' }.
   * Solo el celular emisor puede firmar; tener el codigo permite leer, no inventar pagos.
   * "fijada" es la llave del emisor que este celular ya conoce.
   */
  async function abrir(codigo, key, mensaje, fijada) {
    const txt = await descifrar(key, mensaje);
    if (!txt) return { tipo: 'ilegible' };
    let o;
    try { o = JSON.parse(txt); } catch (e) { return { tipo: 'ilegible' }; }
    if (!o || o.v !== 2) return { tipo: 'ilegible' }; // formato de la version de prueba, sin firma
    if (typeof o.d !== 'string' || typeof o.k !== 'string' || typeof o.s !== 'string') return { tipo: 'falso' };
    if (fijada && fijada !== o.k) return { tipo: 'falso' };
    try {
      const pub = await crypto.subtle.importKey('spki', deB64(o.k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const firmado = te.encode('avisape|v2|' + (await topic(codigo)) + '|' + o.d);
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, deB64(o.s), firmado);
      return ok ? { tipo: 'valido', datos: JSON.parse(o.d), publica: o.k } : { tipo: 'falso' };
    } catch (e) {
      return { tipo: 'falso' };
    }
  }

  /** Lee un pago que vino de afuera: recorta textos y descarta valores imposibles. */
  function pagoDesde(o, ahora = Date.now()) {
    const m = Number(o.m), t = Number(o.t);
    return {
      id: typeof o.i === 'string' ? o.i.slice(0, 64) : '',
      nombre: (typeof o.n === 'string' && o.n.trim() ? o.n : 'Pago').slice(0, 80),
      monto: m > 0 && m <= 100000 ? m : 0,
      codigo: typeof o.c === 'string' ? o.c.replace(/\D/g, '').slice(0, 6) : '',
      hora: t > 0 && t <= ahora + 600000 ? t : ahora,
      raw: typeof o.r === 'string' ? o.r.slice(0, 300) : '',
      fuente: o.f === 'plin' ? 'plin' : 'yape',
      prueba: o.p === true
    };
  }
  const medio = (y) => (y.fuente === 'plin' ? 'Plin' : 'Yape');

  const soles = (m) => 'S/ ' + Number(m).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function mismoDia(a, b = Date.now()) {
    const x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  }

  function inicioDia(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function montoEnVoz(m) {
    const total = Math.round(m * 100), soles = Math.floor(total / 100), cent = total % 100;
    const s = soles === 1 ? '1 sol' : soles + ' soles';
    return cent > 0 ? s + ' con ' + cent : s;
  }

  // ---------- Excel (.xlsx) sin librerías: un ZIP sin compresión ----------
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
      let c = (crc ^ buf[n]) & 0xff;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
      crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const partes = [], central = [];
    let offset = 0;
    for (const f of files) {
      const nm = te.encode(f.name), data = te.encode(f.text), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(12, 0x21, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, nm.length, true);
      partes.push(new Uint8Array(lh.buffer), nm, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(14, 0x21, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nm.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nm);
      offset += 30 + nm.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0);
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, files.length, true); fin.setUint16(10, files.length, true);
    fin.setUint32(12, csize, true); fin.setUint32(16, offset, true);
    return [...partes, ...central, new Uint8Array(fin.buffer)];
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

  function hoja(filas, anchos) {
    let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>';
    anchos.forEach((w, i) => { s += `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`; });
    s += '</cols><sheetData>';
    filas.forEach((fila, r) => {
      s += `<row r="${r + 1}">`;
      fila.forEach((v, c) => {
        const ref = String.fromCharCode(65 + c) + (r + 1);
        s += typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
      });
      s += '</row>';
    });
    return s + '</sheetData></worksheet>';
  }

  const dos = (n) => String(n).padStart(2, '0');
  const fecha = (ms) => { const d = new Date(ms); return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const hora = (ms) => { const d = new Date(ms); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };

  /** Devuelve las partes binarias del .xlsx (para new Blob(partes, {type: XLSX_MIME})) */
  function excel(pagos) {
    const ord = pagos.filter((y) => !y.prueba).sort((a, b) => a.hora - b.hora);
    const h1 = [['Fecha', 'Hora', 'Nombre', 'Monto (S/)', 'Código', 'Medio']];
    ord.forEach((y) => h1.push([fecha(y.hora), hora(y.hora), y.nombre, y.monto > 0 ? y.monto : 'sin monto', y.codigo, medio(y)]));
    const h2 = [['Fecha', 'Pagos', 'Total (S/)']];
    const grupos = new Map();
    ord.filter((y) => y.monto > 0).forEach((y) => {
      const k = fecha(y.hora);
      const g = grupos.get(k) || { n: 0, t: 0 };
      g.n++; g.t = Math.round((g.t + y.monto) * 100) / 100;
      grupos.set(k, g);
    });
    grupos.forEach((g, k) => h2.push([k, g.n, g.t]));
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const WS = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return zip([
      { name: '[Content_Types].xml', text: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${WS}"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${WS}"/></Types>` },
      { name: '_rels/.rels', text: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', text: `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Pagos" sheetId="1" r:id="rId1"/><sheet name="Por día" sheetId="2" r:id="rId2"/></sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', text: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>` },
      { name: 'xl/worksheets/sheet1.xml', text: hoja(h1, [12, 8, 28, 12, 10, 8]) },
      { name: 'xl/worksheets/sheet2.xml', text: hoja(h2, [12, 10, 12]) }
    ]);
  }

  return { normalizar, esValido, formatear, topic, clave, abrir, pagoDesde, medio, soles, mismoDia, inicioDia, montoEnVoz, excel, XLSX_MIME, fecha, hora };
})();

if (typeof module !== 'undefined') module.exports = Nucleo;
