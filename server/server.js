// Servidor de la tienda LunaPhone
// Guarda productos, stock, pedidos y cotizaciones; atiende a la tienda (GitHub Pages) y al panel; envía avisos push.
// Sin dependencias externas: solo Node.js (versión 18 o más nueva).
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = __dirname;
const DIR = process.env.LUNA_DATOS || path.join(BASE, 'datos');
const FOTOS = path.join(DIR, 'fotos');
const WEB = path.join(BASE, '..', 'docs');
const F = {
  cfg: path.join(DIR, 'config.json'),
  datos: path.join(DIR, 'datos.json'),
  usuarios: path.join(DIR, 'usuarios.json'),
  sesiones: path.join(DIR, 'sesiones.json'),
  avisos: path.join(DIR, 'avisos.json'),
  log: path.join(DIR, 'servidor.log'),
};
const ZONA = 'America/Santiago';
const NOMBRE = 'LunaPhone';

fs.mkdirSync(path.join(DIR, 'respaldos'), { recursive: true });
fs.mkdirSync(FOTOS, { recursive: true });

function leer(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } }
function escribir(f, obj) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, f); }
function log(...a) { const l = new Date().toISOString() + ' ' + a.join(' '); console.log(l); try { fs.appendFileSync(F.log, l + '\n'); } catch (e) {} }
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const espera = ms => new Promise(r => setTimeout(r, ms));

/* ---------- configuración ---------- */
let cfg = leer(F.cfg, null);
if (!cfg) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jp = publicKey.export({ format: 'jwk' });
  cfg = {
    puerto: 8790,
    ruta: '/luna',
    origenes: ['https://proyectsvicho.github.io'],
    contactoVapid: 'mailto:contacto@lunaphone.cl',
    vapid: { publica: b64u(Buffer.concat([Buffer.from([4]), unb64u(jp.x), unb64u(jp.y)])), privadaJwk: privateKey.export({ format: 'jwk' }) },
  };
  escribir(F.cfg, cfg);
  log('Configuración nueva creada en', F.cfg);
}
if (process.env.LUNA_PUERTO) cfg.puerto = Number(process.env.LUNA_PUERTO);
const vapidPriv = crypto.createPrivateKey({ key: cfg.vapid.privadaJwk, format: 'jwk' });

/* ---------- usuarios del panel ---------- */
function hashClave(clave, sal) { return crypto.scryptSync(String(clave), sal, 64).toString('hex'); }
function guardarUsuario(u, clave) {
  const us = leer(F.usuarios, {}); const sal = crypto.randomBytes(16).toString('hex');
  us[u] = { sal, hash: hashClave(clave, sal), creado: new Date().toISOString() }; escribir(F.usuarios, us);
}
function leerLinea(q, oculto) {
  return new Promise(res => {
    process.stdout.write(q);
    const st = process.stdin, raw = oculto && st.isTTY; let s = '';
    if (raw) st.setRawMode(true);
    st.setEncoding('utf8'); st.resume();
    const on = ch => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { st.removeListener('data', on); if (raw) st.setRawMode(false); st.pause(); if (raw) process.stdout.write('\n'); return res(s.trim()); }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (c === '\b' || c === '\x7f') { if (s) { s = s.slice(0, -1); if (raw) process.stdout.write('\b \b'); } continue; }
        s += c; if (raw) process.stdout.write('*');
      }
    };
    st.on('data', on);
  });
}
async function configurarUsuarios() {
  const us = leer(F.usuarios, {});
  console.log('   Usuarios existentes: ' + (Object.keys(us).join(', ') || '(ninguno)'));
  let crear = !Object.keys(us).length || /^s/i.test(await leerLinea('   ¿Quieres crear o cambiar un usuario? (s/n): '));
  while (crear) {
    const u = (await leerLinea('   Nombre de usuario (ej: vicho): ')).toLowerCase();
    if (!/^[a-z0-9._-]{2,30}$/.test(u)) { console.log('   Usuario no válido: usa letras, números, punto o guion.'); continue; }
    const p1 = await leerLinea('   Contraseña (mínimo 8 caracteres): ', true);
    if (p1.length < 8) { console.log('   Muy corta, mínimo 8 caracteres.'); continue; }
    const p2 = await leerLinea('   Repite la contraseña: ', true);
    if (p1 !== p2) { console.log('   No coinciden. Probemos otra vez.'); continue; }
    guardarUsuario(u, p1); console.log('   Usuario "' + u + '" guardado.');
    crear = /^s/i.test(await leerLinea('   ¿Crear otro usuario? (s/n): '));
  }
}
function probarLocal() {
  return new Promise(ok => { const r = http.get({ host: '127.0.0.1', port: cfg.puerto, path: '/api/hola', timeout: 3000 }, res => { res.resume(); ok(res.statusCode === 200); }); r.on('error', () => ok(false)); r.on('timeout', () => { r.destroy(); ok(false); }); });
}
async function instalar() {
  const cp = require('child_process'), os = require('os');
  console.log('\n== LunaPhone: instalación en ' + BASE);
  console.log('\n== Usuarios del panel');
  await configurarUsuarios();
  if (process.platform !== 'win32') { console.log('\nLa instalación automática es para Windows. Inicia el servidor con: node server.js'); process.exit(0); }
  console.log('\n== Dejando el servidor encendido siempre');
  const vbs = path.join(process.env.APPDATA || os.homedir(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'LunaPhone.vbs');
  const q = x => x.replace(/"/g, '""');
  fs.writeFileSync(vbs, ['Set sh = CreateObject("WScript.Shell")', 'sh.CurrentDirectory = "' + q(BASE) + '"', 'Do', '  sh.Run """' + q(process.execPath) + '"" server.js", 0, True', '  WScript.Sleep 5000', 'Loop', ''].join('\r\n'));
  const pidF = path.join(DIR, 'server.pid');
  if (await probarLocal()) {
    try { process.kill(Number(fs.readFileSync(pidF, 'utf8'))); console.log('   Reiniciando la versión anterior con la nueva...'); } catch (e) {}
    await espera(7000);
  }
  if (!(await probarLocal())) { cp.spawn('wscript.exe', [vbs], { detached: true, stdio: 'ignore' }).unref(); await espera(4000); }
  console.log((await probarLocal()) ? '   OK  Servidor funcionando en el puerto ' + cfg.puerto + '; se inicia solo al entrar a Windows' : '   !!  El servidor no responde todavía. Revisa ' + F.log);
  console.log('\n== Publicando con Tailscale (https) en la ruta ' + cfg.ruta);
  let ts = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  if (!fs.existsSync(ts)) ts = 'tailscale';
  console.log('   Esto no toca la ruta del Panel MC (/mc).');
  cp.spawnSync(ts, ['funnel', '--bg', '--set-path', cfg.ruta, String(cfg.puerto)], { stdio: 'inherit' });
  let url = '';
  try { const st = JSON.parse(cp.execFileSync(ts, ['status', '--json'], { encoding: 'utf8' })); url = 'https://' + String(st.Self.DNSName || '').replace(/\.$/, '') + cfg.ruta; } catch (e) {}
  cp.spawnSync(ts, ['funnel', 'status'], { stdio: 'inherit' });
  console.log('\n==============================================================');
  console.log(url ? ' Listo. La dirección del servidor de la tienda es:\n   ' + url : ' Copia la dirección https://....ts.net/luna que aparece arriba.');
  console.log('==============================================================\n');
  process.exit(0);
}

/* ---------- datos ---------- */
const MODELOS = [
  ['iPhone 11', '64 GB,128 GB,256 GB'], ['iPhone 11 Pro', '64 GB,256 GB,512 GB'], ['iPhone 11 Pro Max', '64 GB,256 GB,512 GB'],
  ['iPhone SE (2.ª generación)', '64 GB,128 GB,256 GB'],
  ['iPhone 12 mini', '64 GB,128 GB,256 GB'], ['iPhone 12', '64 GB,128 GB,256 GB'], ['iPhone 12 Pro', '128 GB,256 GB,512 GB'], ['iPhone 12 Pro Max', '128 GB,256 GB,512 GB'],
  ['iPhone 13 mini', '128 GB,256 GB,512 GB'], ['iPhone 13', '128 GB,256 GB,512 GB'], ['iPhone 13 Pro', '128 GB,256 GB,512 GB,1 TB'], ['iPhone 13 Pro Max', '128 GB,256 GB,512 GB,1 TB'],
  ['iPhone SE (3.ª generación)', '64 GB,128 GB,256 GB'],
  ['iPhone 14', '128 GB,256 GB,512 GB'], ['iPhone 14 Plus', '128 GB,256 GB,512 GB'], ['iPhone 14 Pro', '128 GB,256 GB,512 GB,1 TB'], ['iPhone 14 Pro Max', '128 GB,256 GB,512 GB,1 TB'],
  ['iPhone 15', '128 GB,256 GB,512 GB'], ['iPhone 15 Plus', '128 GB,256 GB,512 GB'], ['iPhone 15 Pro', '128 GB,256 GB,512 GB,1 TB'], ['iPhone 15 Pro Max', '256 GB,512 GB,1 TB'],
  ['iPhone 16e', '128 GB,256 GB,512 GB'], ['iPhone 16', '128 GB,256 GB,512 GB'], ['iPhone 16 Plus', '128 GB,256 GB,512 GB'], ['iPhone 16 Pro', '128 GB,256 GB,512 GB,1 TB'], ['iPhone 16 Pro Max', '256 GB,512 GB,1 TB'],
  ['iPhone 17e', '256 GB,512 GB'], ['iPhone 17', '256 GB,512 GB'], ['iPhone Air', '256 GB,512 GB,1 TB'], ['iPhone 17 Pro', '256 GB,512 GB,1 TB'], ['iPhone 17 Pro Max', '256 GB,512 GB,1 TB,2 TB'],
  ['iPhone 18 Pro', '256 GB,512 GB,1 TB,2 TB'], ['iPhone 18 Pro Max', '256 GB,512 GB,1 TB,2 TB'], ['iPhone Duo', ''],
].map(([nombre, caps]) => ({ nombre, capacidades: caps ? caps.split(',') : [] }));

function semilla() {
  const ahora = new Date().toISOString();
  const p = (id, o) => [id, Object.assign({ id, categoria: 'audifonos', precio: null, precioAntes: null, stock: 0, fotos: [], descripcion: '', detalles: {}, visible: true, destacado: false, orden: 0, creado: ahora }, o)];
  return {
    version: 1, contador: 1000,
    productos: Object.fromEntries([
      p('airbuds-pro-3', { nombre: 'AirBuds Pro 3', stock: 20, fotos: ['img/airbuds-pro.svg'], orden: 1, destacado: true }),
      p('airbuds-4', { nombre: 'AirBuds 4', stock: 5, fotos: ['img/airbuds-4.svg'], orden: 2 }),
      p('airbuds-pro-2', { nombre: 'AirBuds Pro 2', stock: 5, precio: 19990, precioAntes: 24990, fotos: ['img/airbuds-pro.svg'], descripcion: 'Sin cancelación activa de ruido (ANC).', orden: 3 }),
    ]),
    pedidos: {}, cotizaciones: {},
    ajustes: {
      whatsapp: '', instagram: 'lunaphone_cl', correo: '',
      envioCosto: 0, envioTexto: 'Envíos a todo Chile',
      retiroActivo: false, retiroTexto: '',
      horasReserva: 48,
      banco: { titular: '', rut: '', banco: '', tipoCuenta: '', numero: '', correo: '' },
      garantia: 'Todos los productos tienen 7 días de garantía desde la compra por fallas técnicas. Si el producto falla, lo revisamos y te ofrecemos un cambio por el mismo producto o la devolución del dinero. La garantía no cubre golpes, caídas, contacto con agua ni uso incorrecto. Sin devoluciones, solo soluciones.',
      modelos: MODELOS,
    },
  };
}
let DB = leer(F.datos, null);
if (!DB) { DB = semilla(); escribir(F.datos, DB); log('Datos iniciales creados (AirBuds Pro 3: 20, AirBuds 4: 5, AirBuds Pro 2: 5)'); }
function guardar() { DB.version++; escribir(F.datos, DB); }
function respaldo() {
  const f = path.join(DIR, 'respaldos', 'datos-' + fechaChile().iso + '.json');
  if (!fs.existsSync(f)) { fs.writeFileSync(f, JSON.stringify(DB)); log('Respaldo', f); }
  const todos = fs.readdirSync(path.join(DIR, 'respaldos')).filter(x => x.startsWith('datos-')).sort();
  while (todos.length > 60) fs.unlinkSync(path.join(DIR, 'respaldos', todos.shift()));
}
function fechaChile(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
const pesos = n => '$' + Math.round(n).toLocaleString('es-CL');

/* ---------- sesiones ---------- */
let SES = leer(F.sesiones, {});
const fallos = new Map();
function nuevaSesion(u) { const t = crypto.randomBytes(32).toString('hex'); SES[t] = { u, exp: Date.now() + 60 * 864e5 }; escribir(F.sesiones, SES); return t; }
function sesion(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  const s = m && SES[m[1]];
  if (!s) return null;
  if (s.exp < Date.now()) { delete SES[m[1]]; escribir(F.sesiones, SES); return null; }
  return { token: m[1], u: s.u };
}

/* ---------- límites para formularios públicos ---------- */
const cupos = new Map();
function cupo(clave, max, ventanaMs) {
  const ahora = Date.now(), l = (cupos.get(clave) || []).filter(t => ahora - t < ventanaMs);
  if (l.length >= max) { cupos.set(clave, l); return false; }
  l.push(ahora); cupos.set(clave, l); return true;
}

/* ---------- utilidades de validación ---------- */
const txt = (v, max = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const txtLargo = (v, max = 2000) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const entero = (v, min = 0, max = 1e9) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null; };
const precioOk = v => (v === null || v === '' || v === undefined) ? null : entero(v, 0, 50e6);
const idOk = s => /^[a-z0-9][a-z0-9-]{0,59}$/.test(String(s));
const fotoOk = s => /^(img\/[a-z0-9._-]+\.(svg|png|jpg|webp)|fotos\/[a-z0-9-]+\.(jpg|png|webp))$/.test(String(s));
function guardarFoto(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw Object.assign(new Error('La foto debe ser JPG, PNG o WebP.'), { status: 400 });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) throw Object.assign(new Error('La foto pesa más de 4 MB.'), { status: 400 });
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const nombre = Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(FOTOS, nombre), buf);
  return 'fotos/' + nombre;
}
function borrarFotosSinUso() {
  const usadas = new Set();
  for (const p of Object.values(DB.productos)) (p.fotos || []).forEach(f => usadas.add(f));
  for (const c of Object.values(DB.cotizaciones)) (c.fotos || []).forEach(f => usadas.add(f));
  const limite = Date.now() - 864e5;
  for (const f of fs.readdirSync(FOTOS)) {
    if (usadas.has('fotos/' + f)) continue;
    try { if (fs.statSync(path.join(FOTOS, f)).mtimeMs < limite) fs.unlinkSync(path.join(FOTOS, f)); } catch (e) {}
  }
}

/* ---------- productos ---------- */
const CATEGORIAS = ['audifonos', 'reacondicionados', 'celulares', 'accesorios'];
function limpiarProducto(id, b, previo) {
  const nombre = txt(b.nombre, 80);
  if (!nombre) throw Object.assign(new Error('Falta el nombre del producto.'), { status: 400 });
  const d = b.detalles && typeof b.detalles === 'object' ? b.detalles : {};
  return {
    id, nombre,
    categoria: CATEGORIAS.includes(b.categoria) ? b.categoria : 'accesorios',
    precio: precioOk(b.precio), precioAntes: precioOk(b.precioAntes),
    stock: entero(b.stock, 0, 100000) || 0,
    fotos: (Array.isArray(b.fotos) ? b.fotos : []).filter(fotoOk).slice(0, 8),
    descripcion: txtLargo(b.descripcion, 1500),
    detalles: {
      modelo: txt(d.modelo, 60), capacidad: txt(d.capacidad, 20), color: txt(d.color, 40),
      condicion: txt(d.condicion, 40), bateria: d.bateria === '' || d.bateria == null ? '' : entero(d.bateria, 0, 100),
      garantia: txt(d.garantia, 120), incluye: txt(d.incluye, 200),
    },
    visible: b.visible !== false, destacado: !!b.destacado,
    orden: entero(b.orden, -9999, 9999) || 0,
    creado: (previo && previo.creado) || new Date().toISOString(), mod: new Date().toISOString(),
  };
}
function productoPublico(p) {
  const { id, nombre, categoria, precio, precioAntes, stock, fotos, descripcion, detalles, destacado, orden } = p;
  return { id, nombre, categoria, precio, precioAntes, stock, fotos, descripcion, detalles, destacado, orden };
}

/* ---------- pedidos ---------- */
const ESTADOS_PEDIDO = ['pendiente', 'pagado', 'enviado', 'entregado', 'cancelado'];
function crearPedido(b) {
  const A = DB.ajustes;
  const items = Array.isArray(b.items) ? b.items.slice(0, 30) : [];
  if (!items.length) throw Object.assign(new Error('El carrito está vacío.'), { status: 400 });
  const c = b.cliente || {};
  const cliente = { nombre: txt(c.nombre, 80), telefono: txt(c.telefono, 30), correo: txt(c.correo, 100), rut: txt(c.rut, 15), region: txt(c.region, 60), comuna: txt(c.comuna, 60), direccion: txt(c.direccion, 160), notas: txtLargo(c.notas, 500) };
  const entrega = b.entrega === 'retiro' && A.retiroActivo ? 'retiro' : 'envio';
  if (!cliente.nombre || !cliente.telefono) throw Object.assign(new Error('Escribe tu nombre y tu teléfono.'), { status: 400 });
  if (cliente.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cliente.correo)) throw Object.assign(new Error('Revisa tu correo.'), { status: 400 });
  if (entrega === 'envio' && (!cliente.region || !cliente.comuna || !cliente.direccion)) throw Object.assign(new Error('Escribe la región, la comuna y la dirección para el envío.'), { status: 400 });
  // Junta cantidades por producto y revisa stock y precio en el servidor
  const cant = new Map();
  for (const it of items) { const id = String(it.id || ''); const n = entero(it.cant, 1, 50); if (!idOk(id) || !n) continue; cant.set(id, (cant.get(id) || 0) + n); }
  const lineas = [];
  for (const [id, n] of cant) {
    const p = DB.productos[id];
    if (!p || !p.visible || p.precio == null) throw Object.assign(new Error('Un producto del carrito ya no está a la venta. Actualiza la página.'), { status: 409 });
    if (p.stock < n) throw Object.assign(new Error(p.stock ? `Solo quedan ${p.stock} de ${p.nombre}.` : `${p.nombre} se agotó.`), { status: 409, stock: { [id]: p.stock } });
    lineas.push({ id, nombre: p.nombre, precio: p.precio, cant: n, foto: (p.fotos || [])[0] || '' });
  }
  if (!lineas.length) throw Object.assign(new Error('El carrito está vacío.'), { status: 400 });
  for (const l of lineas) DB.productos[l.id].stock -= l.cant;
  const subtotal = lineas.reduce((s, l) => s + l.precio * l.cant, 0);
  const envio = entrega === 'envio' ? (entero(A.envioCosto, 0) || 0) : 0;
  DB.contador = (DB.contador || 1000) + 1;
  const numero = String(DB.contador);
  const ahora = new Date().toISOString();
  const ped = { numero, clave: crypto.randomBytes(12).toString('hex'), fecha: ahora, estado: 'pendiente', items: lineas, subtotal, envio, total: subtotal + envio, entrega, cliente, seguimiento: '', nota: '', historial: [{ fecha: ahora, estado: 'pendiente', por: 'cliente' }] };
  DB.pedidos[numero] = ped; guardar();
  log('Pedido nuevo', numero, pesos(ped.total));
  avisar({ title: `Pedido N° ${numero} · ${pesos(ped.total)}`, body: `${cliente.nombre}: ${lineas.map(l => l.cant + '× ' + l.nombre).join(', ')}. Pago por transferencia pendiente.`, url: '#pedidos', tag: 'pedido-' + numero }).catch(() => {});
  return ped;
}
function pedidoCliente(p) {
  const A = DB.ajustes;
  return { numero: p.numero, fecha: p.fecha, estado: p.estado, items: p.items, subtotal: p.subtotal, envio: p.envio, total: p.total, entrega: p.entrega, seguimiento: p.seguimiento, nombre: p.cliente.nombre, banco: A.banco, whatsapp: A.whatsapp, horasReserva: A.horasReserva, retiroTexto: p.entrega === 'retiro' ? A.retiroTexto : '' };
}
function cambiarEstado(p, estado, por, extra) {
  if (!ESTADOS_PEDIDO.includes(estado) || estado === p.estado) return;
  if (estado === 'cancelado') { for (const l of p.items) if (DB.productos[l.id]) DB.productos[l.id].stock += l.cant; }
  if (p.estado === 'cancelado') {
    for (const l of p.items) { const pr = DB.productos[l.id]; if (!pr || pr.stock < l.cant) throw Object.assign(new Error(`No hay stock suficiente de ${l.nombre} para reactivar el pedido.`), { status: 409 }); }
    for (const l of p.items) DB.productos[l.id].stock -= l.cant;
  }
  p.estado = estado;
  p.historial.push(Object.assign({ fecha: new Date().toISOString(), estado, por }, extra || {}));
}
function vencerPedidos() {
  const h = Number(DB.ajustes.horasReserva) || 0;
  if (!h) return;
  let n = 0;
  for (const p of Object.values(DB.pedidos)) {
    if (p.estado === 'pendiente' && Date.now() - Date.parse(p.fecha) > h * 3600e3) { cambiarEstado(p, 'cancelado', 'sistema', { motivo: `Sin pago después de ${h} horas` }); n++; }
  }
  if (n) { guardar(); log('Pedidos vencidos y stock devuelto:', n); }
}

/* ---------- cotizaciones (vende tu iPhone) ---------- */
const ESTADOS_COT = ['nueva', 'contactado', 'ofertada', 'comprado', 'descartada'];
function crearCotizacion(b) {
  const modelo = txt(b.modelo, 60);
  if (!DB.ajustes.modelos.some(m => m.nombre === modelo)) throw Object.assign(new Error('Elige el modelo de tu iPhone.'), { status: 400 });
  const nombre = txt(b.nombre, 80), telefono = txt(b.telefono, 30);
  if (!nombre || !telefono) throw Object.assign(new Error('Escribe tu nombre y tu WhatsApp para enviarte la oferta.'), { status: 400 });
  const fotos = (Array.isArray(b.fotos) ? b.fotos : []).slice(0, 4).map(guardarFoto);
  const id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const ahora = new Date().toISOString();
  const c = {
    id, fecha: ahora, estado: 'nueva', modelo, capacidad: txt(b.capacidad, 20), color: txt(b.color, 40),
    bateria: b.bateria === '' || b.bateria == null ? '' : entero(b.bateria, 0, 100),
    pantalla: txt(b.pantalla, 40), carcasa: txt(b.carcasa, 40), faceid: txt(b.faceid, 20), reparaciones: txt(b.reparaciones, 120), caja: txt(b.caja, 40),
    comentario: txtLargo(b.comentario, 800), nombre, telefono, comuna: txt(b.comuna, 60), fotos, oferta: null, nota: '',
  };
  DB.cotizaciones[id] = c; guardar();
  log('Cotización nueva', id, modelo);
  avisar({ title: `Quieren vender un ${modelo}`, body: `${nombre} · ${c.capacidad || ''}${c.bateria !== '' ? ' · batería ' + c.bateria + '%' : ''}`, url: '#cotizaciones', tag: 'cot-' + id }).catch(() => {});
  return c;
}

/* ---------- Web Push (RFC 8291 + VAPID RFC 8292) ---------- */
function hmac(k, d) { return crypto.createHmac('sha256', k).update(d).digest(); }
function cifrar(sub, texto) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), shared = ecdh.computeSecret(uaPub);
  const salt = crypto.randomBytes(16);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const cuerpo = Buffer.concat([c.update(Buffer.concat([Buffer.from(texto), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, cuerpo]);
}
function jwtVapid(endpoint) {
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: cfg.contactoVapid }));
  const firma = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: vapidPriv, dsaEncoding: 'ieee-p1363' });
  return h + '.' + p + '.' + b64u(firma);
}
function enviarPush(sub, datos) {
  return new Promise(resolve => {
    let cuerpo;
    try { cuerpo = cifrar(sub, JSON.stringify(datos)); } catch (e) { return resolve({ status: 0, err: e.message }); }
    const u = new URL(sub.endpoint);
    const req = https.request({ method: 'POST', hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, timeout: 15000, headers: {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', 'Content-Length': cuerpo.length,
      TTL: '86400', Urgency: 'high', Authorization: `vapid t=${jwtVapid(sub.endpoint)}, k=${cfg.vapid.publica}`,
    } }, res => { let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ status: res.statusCode, body: b.slice(0, 300) })); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', e => resolve({ status: 0, err: e.message }));
    req.end(cuerpo);
  });
}
let AV = leer(F.avisos, { subs: {} });
async function avisar(datos, usuario) {
  let ok = 0, malos = 0;
  for (const [id, s] of Object.entries(AV.subs)) {
    if (usuario && s.u !== usuario) continue;
    const r = await enviarPush(s.sub, datos);
    if (r.status >= 200 && r.status < 300) ok++;
    else { log('Aviso falló', r.status, r.err || r.body || ''); if (r.status === 404 || r.status === 410) { delete AV.subs[id]; malos++; } }
  }
  if (malos) escribir(F.avisos, AV);
  return ok;
}

/* ---------- HTTP ---------- */
function origenOk(o) { return !!o && (cfg.origenes.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)); }
function enviar(res, code, obj, req) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const o = req.headers.origin;
  if (origenOk(o)) Object.assign(h, { 'Access-Control-Allow-Origin': o, Vary: 'Origin' });
  res.writeHead(code, h); res.end(JSON.stringify(obj));
}
function cuerpo(req, max = 300000) {
  return new Promise((ok, mal) => {
    let n = 0; const ch = [];
    req.on('data', d => { n += d.length; if (n > max) { mal(Object.assign(new Error('Lo que enviaste pesa demasiado. Prueba con fotos más livianas.'), { status: 413 })); req.destroy(); } else ch.push(d); });
    req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString('utf8')) : {}); } catch (e) { mal(Object.assign(new Error('Datos no válidos'), { status: 400 })); } });
    req.on('error', mal);
  });
}
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css', '.ico': 'image/x-icon' };
function archivo(res, f, cache) {
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': cache || 'no-cache', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  fs.createReadStream(f).pipe(res);
}
function estatico(req, res, p) {
  const mf = /^\/fotos\/([a-z0-9-]+\.(jpg|png|webp))$/.exec(p);
  if (mf) { const f = path.join(FOTOS, mf[1]); if (fs.existsSync(f)) return archivo(res, f, 'public, max-age=31536000, immutable'); res.writeHead(404); return res.end('No encontrado'); }
  if (p === '/' || p.endsWith('/')) p += 'index.html';
  let f;
  try { f = path.normalize(path.join(WEB, decodeURIComponent(p))); } catch (e) { res.writeHead(400); return res.end(); }
  if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('No encontrado'); }
  archivo(res, f);
}
const ipDe = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = u.pathname;
  if (cfg.ruta && p.startsWith(cfg.ruta + '/')) p = p.slice(cfg.ruta.length); // por si Tailscale no quita la ruta
  if (req.method === 'OPTIONS') {
    const o = req.headers.origin, h = { 'Access-Control-Max-Age': '600' };
    if (origenOk(o)) Object.assign(h, { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', Vary: 'Origin' });
    res.writeHead(204, h); return res.end();
  }
  if (!p.startsWith('/api/')) return estatico(req, res, p);
  try {
    /* --- públicas --- */
    if (p === '/api/hola') return enviar(res, 200, { ok: true, nombre: NOMBRE }, req);
    if (p === '/api/tienda' && req.method === 'GET') {
      const A = DB.ajustes;
      const productos = Object.values(DB.productos).filter(x => x.visible).map(productoPublico);
      return enviar(res, 200, { version: DB.version, productos, ajustes: { whatsapp: A.whatsapp, instagram: A.instagram, correo: A.correo, envioCosto: A.envioCosto, envioTexto: A.envioTexto, retiroActivo: A.retiroActivo, retiroTexto: A.retiroTexto, garantia: A.garantia, horasReserva: A.horasReserva, modelos: A.modelos } }, req);
    }
    if (p === '/api/pedidos' && req.method === 'POST') {
      if (!cupo('ped|' + ipDe(req), 8, 3600e3)) return enviar(res, 429, { error: 'Hiciste muchos pedidos seguidos. Escríbenos por WhatsApp para terminar la compra.' }, req);
      const ped = crearPedido(await cuerpo(req, 30000));
      return enviar(res, 200, Object.assign(pedidoCliente(ped), { clave: ped.clave }), req);
    }
    let m = /^\/api\/pedidos\/(\d{1,8})$/.exec(p);
    if (m && req.method === 'GET') {
      const ped = DB.pedidos[m[1]];
      if (!ped || u.searchParams.get('k') !== ped.clave) return enviar(res, 404, { error: 'No encontramos ese pedido.' }, req);
      return enviar(res, 200, pedidoCliente(ped), req);
    }
    if (p === '/api/cotizaciones' && req.method === 'POST') {
      if (!cupo('cot|' + ipDe(req), 6, 3600e3)) return enviar(res, 429, { error: 'Enviaste varias cotizaciones seguidas. Escríbenos por WhatsApp.' }, req);
      const c = crearCotizacion(await cuerpo(req, 8 * 1024 * 1024));
      return enviar(res, 200, { ok: true, id: c.id, whatsapp: DB.ajustes.whatsapp }, req);
    }
    if (p === '/api/push/clave') return enviar(res, 200, { clave: cfg.vapid.publica }, req);
    if (p === '/api/entrar' && req.method === 'POST') {
      const b = await cuerpo(req, 2000);
      const usr = String(b.usuario || '').trim().toLowerCase(), k = usr + '|' + ipDe(req), f = fallos.get(k) || { n: 0, t: 0 };
      if (f.n >= 6 && Date.now() - f.t < 15 * 60e3) return enviar(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' }, req);
      const us = leer(F.usuarios, {})[usr];
      const bien = us && crypto.timingSafeEqual(Buffer.from(hashClave(b.clave || '', us.sal), 'hex'), Buffer.from(us.hash, 'hex'));
      if (!bien) { fallos.set(k, { n: f.n + 1, t: Date.now() }); log('Ingreso fallido', usr); return enviar(res, 401, { error: 'Usuario o contraseña incorrectos.' }, req); }
      fallos.delete(k); log('Ingreso', usr);
      return enviar(res, 200, { token: nuevaSesion(usr), usuario: usr }, req);
    }

    /* --- panel (con sesión) --- */
    const s = sesion(req);
    if (!s) return enviar(res, 401, { error: 'Tu sesión venció. Vuelve a entrar.' }, req);
    if (p === '/api/salir' && req.method === 'POST') { delete SES[s.token]; escribir(F.sesiones, SES); return enviar(res, 200, { ok: true }, req); }
    if (p === '/api/admin/datos' && req.method === 'GET') {
      if (u.searchParams.get('v') === String(DB.version)) return enviar(res, 200, { igual: true, version: DB.version }, req);
      return enviar(res, 200, { version: DB.version, productos: DB.productos, pedidos: DB.pedidos, cotizaciones: DB.cotizaciones, ajustes: DB.ajustes, usuario: s.u }, req);
    }
    m = /^\/api\/admin\/productos\/([a-z0-9-]{1,60})$/.exec(p);
    if (m) {
      if (req.method === 'PUT') {
        if (!idOk(m[1])) return enviar(res, 400, { error: 'Código de producto no válido.' }, req);
        DB.productos[m[1]] = limpiarProducto(m[1], await cuerpo(req, 50000), DB.productos[m[1]]); guardar();
        return enviar(res, 200, { ok: true, version: DB.version, producto: DB.productos[m[1]] }, req);
      }
      if (req.method === 'DELETE') { delete DB.productos[m[1]]; guardar(); log('Producto borrado', m[1], 'por', s.u); return enviar(res, 200, { ok: true, version: DB.version }, req); }
    }
    if (p === '/api/admin/stock' && req.method === 'POST') {
      const b = await cuerpo(req, 2000), pr = DB.productos[String(b.id)];
      if (!pr) return enviar(res, 404, { error: 'Ese producto ya no existe.' }, req);
      pr.stock = Math.max(0, pr.stock + (entero(b.cambio, -100000, 100000) || 0)); pr.mod = new Date().toISOString(); guardar();
      return enviar(res, 200, { ok: true, version: DB.version, stock: pr.stock }, req);
    }
    if (p === '/api/admin/fotos' && req.method === 'POST') {
      const b = await cuerpo(req, 6 * 1024 * 1024);
      return enviar(res, 200, { ok: true, foto: guardarFoto(b.data) }, req);
    }
    m = /^\/api\/admin\/pedidos\/(\d{1,8})$/.exec(p);
    if (m && req.method === 'PUT') {
      const ped = DB.pedidos[m[1]];
      if (!ped) return enviar(res, 404, { error: 'Ese pedido no existe.' }, req);
      const b = await cuerpo(req, 5000);
      if (b.estado) cambiarEstado(ped, String(b.estado), s.u);
      if (b.seguimiento !== undefined) ped.seguimiento = txt(b.seguimiento, 120);
      if (b.nota !== undefined) ped.nota = txtLargo(b.nota, 800);
      guardar();
      return enviar(res, 200, { ok: true, version: DB.version, pedido: ped }, req);
    }
    if (m && req.method === 'DELETE') {
      const ped = DB.pedidos[m[1]];
      if (ped && ped.estado === 'pendiente') cambiarEstado(ped, 'cancelado', s.u);
      delete DB.pedidos[m[1]]; guardar(); log('Pedido borrado', m[1], 'por', s.u);
      return enviar(res, 200, { ok: true, version: DB.version }, req);
    }
    m = /^\/api\/admin\/cotizaciones\/([a-z0-9]{4,30})$/.exec(p);
    if (m && req.method === 'PUT') {
      const c = DB.cotizaciones[m[1]];
      if (!c) return enviar(res, 404, { error: 'Esa cotización no existe.' }, req);
      const b = await cuerpo(req, 5000);
      if (ESTADOS_COT.includes(b.estado)) c.estado = b.estado;
      if (b.oferta !== undefined) c.oferta = precioOk(b.oferta);
      if (b.nota !== undefined) c.nota = txtLargo(b.nota, 800);
      guardar();
      return enviar(res, 200, { ok: true, version: DB.version }, req);
    }
    if (m && req.method === 'DELETE') { delete DB.cotizaciones[m[1]]; guardar(); return enviar(res, 200, { ok: true, version: DB.version }, req); }
    if (p === '/api/admin/ajustes' && req.method === 'PUT') {
      const b = await cuerpo(req, 60000), A = DB.ajustes, bk = b.banco || {};
      A.whatsapp = txt(b.whatsapp, 20).replace(/[^\d+]/g, '');
      A.instagram = txt(b.instagram, 40).replace(/^@/, '');
      A.correo = txt(b.correo, 100);
      A.envioCosto = entero(b.envioCosto, 0, 1e6) || 0;
      A.envioTexto = txt(b.envioTexto, 120);
      A.retiroActivo = !!b.retiroActivo; A.retiroTexto = txt(b.retiroTexto, 200);
      A.horasReserva = entero(b.horasReserva, 0, 720) || 0;
      A.banco = { titular: txt(bk.titular, 80), rut: txt(bk.rut, 15), banco: txt(bk.banco, 60), tipoCuenta: txt(bk.tipoCuenta, 40), numero: txt(bk.numero, 30), correo: txt(bk.correo, 100) };
      A.garantia = txtLargo(b.garantia, 1500);
      if (Array.isArray(b.modelos)) {
        const ms = b.modelos.slice(0, 80).map(x => ({ nombre: txt(x.nombre, 60), capacidades: (Array.isArray(x.capacidades) ? x.capacidades : []).map(c => txt(c, 12)).filter(Boolean).slice(0, 8) })).filter(x => x.nombre);
        if (ms.length) A.modelos = ms;
      }
      guardar();
      return enviar(res, 200, { ok: true, version: DB.version }, req);
    }
    if (p === '/api/push/suscribir' && req.method === 'POST') {
      const b = await cuerpo(req, 5000), sub = b.sub;
      if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return enviar(res, 400, { error: 'Suscripción no válida' }, req);
      const id = crypto.createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 24);
      AV.subs[id] = { u: s.u, sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, desde: new Date().toISOString(), equipo: txt(b.equipo, 80) };
      escribir(F.avisos, AV); log('Avisos activados para', s.u, b.equipo || '');
      return enviar(res, 200, { ok: true }, req);
    }
    if (p === '/api/push/prueba' && req.method === 'POST') {
      const n = await avisar({ title: 'LunaPhone', body: 'Los avisos funcionan. Te llegará uno con cada pedido y cada cotización nueva.', url: '#pedidos', tag: 'prueba' }, s.u);
      return enviar(res, 200, { enviados: n }, req);
    }
    return enviar(res, 404, { error: 'No encontrado' }, req);
  } catch (e) {
    if (e.status) return enviar(res, e.status, Object.assign({ error: e.message }, e.stock ? { stock: e.stock } : {}), req);
    log('Error', e.stack || e.message); return enviar(res, 500, { error: 'Error del servidor' }, req);
  }
});

/* ---------- arranque ---------- */
const arg = process.argv[2];
if (arg === '--instalar') instalar().catch(e => { console.error('Error:', e.message); process.exit(1); });
else if (arg === '--configurar') configurarUsuarios().then(() => process.exit(0));
else if (arg === '--usuarios') { console.log(Object.keys(leer(F.usuarios, {})).join('\n') || '(ninguno)'); process.exit(0); }
else if (arg === '--crear-usuario') {
  const usr = String(process.argv[3] || '').trim().toLowerCase(), clave = process.env.LUNA_CLAVE || '';
  if (!/^[a-z0-9._-]{2,30}$/.test(usr)) { console.error('Usuario no válido.'); process.exit(1); }
  if (clave.length < 8) { console.error('La contraseña debe tener al menos 8 caracteres.'); process.exit(1); }
  guardarUsuario(usr, clave); console.log('Usuario "' + usr + '" guardado.'); process.exit(0);
}
else if (require.main === module) {
  try { fs.writeFileSync(path.join(DIR, 'server.pid'), String(process.pid)); } catch (e) {}
  srv.on('error', e => { log('No se pudo abrir el puerto', cfg.puerto, e.code); process.exit(1); });
  srv.listen(cfg.puerto, () => {
    log(`${NOMBRE} escuchando en http://localhost:${cfg.puerto}`);
    log('Usuarios del panel:', Object.keys(leer(F.usuarios, {})).join(', ') || '(ninguno: crea uno con instalar.cmd)');
  });
  const tarea = () => { try { vencerPedidos(); respaldo(); borrarFotosSinUso(); } catch (e) { log('Error tarea', e.message); } };
  setInterval(tarea, 5 * 60e3); setTimeout(tarea, 5e3);
  process.on('SIGINT', () => { escribir(F.datos, DB); process.exit(0); });
}
module.exports = { srv };
