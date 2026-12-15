'use strict';
// Evidencias: subida, validación del contenido real del archivo, alcance,
// aprobación por un tercero y su efecto sobre la verificación de la gestión.
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

// Carpeta temporal propia: las pruebas no deben escribir en uploads/ del proyecto.
// Se fija ANTES de cargar el entorno, que arrastra el servicio de evidencias.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sgr-evidencias-'));
process.env.EVIDENCIAS_DIR = TMP;

const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevo } = require('./helpers/entorno');
const { main } = require('../scripts/preparar-demo');
const preparar = require('../scripts/preparar-matriz');
const { hoyChile } = require('../src/utils/fechas');

const CLAVE = 'Demo2026x';
const silencio = () => {};
const dos = n => String(n).padStart(2, '0');
const sumar = (f, n) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`; };

// PNG de 1×1 real: pasa la comprobación de los primeros bytes.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n').toString('base64');

async function escena() {
  const c = await nuevo();
  await main({ aplicar: true, forzar: false, claveDemo: CLAVE }, silencio);
  await preparar.main({ aplicar: true, claveDemo: CLAVE, datosDemo: false }, silencio);
  c.hoy = hoyChile();
  c.db.sqlite.prepare('UPDATE periodos SET fecha_inicio = ?, fecha_fin = ?').run(sumar(c.hoy, -60), sumar(c.hoy, 60));
  c.u = {};
  for (const k of ['apoyo', 'social', 'delegado', 'coordinador', 'consultor']) {
    const r = await c.login(`${k}@demo.sgr.cl`, CLAVE);
    assert.equal(r.statusCode, 200, `login ${k}`);
    c.u[k] = { token: r.cuerpo.token, id: r.cuerpo.user.id };
  }
  c.pide = (q, metodo, ruta, body) => c.llamar(metodo, ruta, { token: c.u[q].token, body });
  const item = c.db.sqlite.prepare("SELECT id_item FROM items_metas WHERE codigo = 'ATN-USU'").get().id_item;
  const g = await c.pide('apoyo', 'POST', '/gestiones', {
    fecha_gestion: c.hoy, actividad: 'Atención de vecina en mesón', id_item: item,
    contacto_nombre: 'Camila Rojas', contacto_telefono: '+56912345678', contacto_rut: '12345678-5'
  });
  assert.equal(g.statusCode, 201);
  c.idGestion = g.cuerpo.id;
  return c;
}
const subir = (c, quien, extra = {}) => c.pide(quien, 'POST', '/evidencias', {
  id_gestion: c.idGestion, nombre: 'foto-atencion.png', tipo: 'image/png', datos: PNG, descripcion: 'Registro de la atención', ...extra
});

test('subir una evidencia a una gestión propia la deja pendiente de revisión', async () => {
  const c = await escena();
  const r = await subir(c, 'apoyo');
  assert.equal(r.statusCode, 201);
  assert.equal(r.cuerpo.data.estado, 'Pendiente');
  assert.equal(r.cuerpo.data.codigo, 'EVI-00001');
  assert.equal(r.cuerpo.data.nombre_archivo, 'foto-atencion.png');
  assert.equal(r.cuerpo.data.tipo, 'image/png');
  assert.ok(r.cuerpo.data.tamano > 0);

  // el archivo quedó en disco con nombre aleatorio, no con el que mandó el usuario
  const fila = c.db.sqlite.prepare('SELECT archivo FROM evidencias WHERE id_evidencia = 1').get();
  assert.match(fila.archivo, /^[a-f0-9]{32}\.png$/);
  assert.ok(fs.existsSync(path.join(TMP, fila.archivo)));
  assert.ok(!fs.existsSync(path.join(TMP, 'foto-atencion.png')));
});

test('el servidor no cree lo que declara el cliente: comprueba los bytes del archivo', async () => {
  const c = await escena();
  const antes = fs.readdirSync(TMP).length;

  // tipo fuera de la lista blanca
  assert.equal((await subir(c, 'apoyo', { tipo: 'text/html', datos: Buffer.from('<script>alert(1)</script>').toString('base64') })).statusCode, 422);
  assert.equal((await subir(c, 'apoyo', { tipo: 'application/x-php' })).statusCode, 422);

  // dice que es PNG pero manda un PDF
  const mentira = await subir(c, 'apoyo', { tipo: 'image/png', datos: PDF });
  assert.equal(mentira.statusCode, 422);
  assert.match(mentira.cuerpo.message, /no corresponde/i);

  // base64 inválido y archivo vacío
  assert.equal((await subir(c, 'apoyo', { datos: 'esto no es base64 !!!' })).statusCode, 422);
  assert.equal((await subir(c, 'apoyo', { datos: '' })).statusCode, 422);

  // demasiado grande (el tope por defecto son 5 MB)
  const enorme = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(6 * 1024 * 1024)]).toString('base64');
  const grande = await subir(c, 'apoyo', { datos: enorme });
  assert.equal(grande.statusCode, 422);
  assert.match(grande.cuerpo.message, /MB/);

  // nada de lo anterior dejó basura en disco
  assert.equal(fs.readdirSync(TMP).length, antes, 'un archivo rechazado no se escribe');
});

test('una evidencia cuelga de una gestión o de un compromiso, nunca de ambos ni de ninguno', async () => {
  const c = await escena();
  assert.equal((await c.pide('apoyo', 'POST', '/evidencias', { nombre: 'x.png', tipo: 'image/png', datos: PNG })).statusCode, 400);
  assert.equal((await subir(c, 'apoyo', { id_tubo: 1 })).statusCode, 400);
  // gestión de otra delegación o inexistente
  assert.equal((await subir(c, 'apoyo', { id_gestion: 9999 })).statusCode, 404);
});

test('alcance: el funcionario ve solo las suyas y la jefatura ve las de la delegación', async () => {
  const c = await escena();
  assert.equal((await subir(c, 'apoyo')).statusCode, 201);

  const propias = await c.pide('apoyo', 'GET', '/evidencias');
  assert.equal(propias.cuerpo.data.length, 1);

  // otro funcionario de la misma delegación no la ve
  const ajeno = await c.pide('social', 'GET', '/evidencias');
  assert.equal(ajeno.cuerpo.data.length, 0);
  // ni puede descargar el archivo
  assert.equal((await c.pide('social', 'GET', '/evidencias/1/archivo')).statusCode, 404);

  // la jefatura sí
  const jefa = await c.pide('delegado', 'GET', '/evidencias');
  assert.equal(jefa.cuerpo.data.length, 1);
  assert.equal(jefa.cuerpo.data[0].subido_por, propias.cuerpo.data[0].subido_por);

  // el consultor solo lee: no puede subir
  assert.equal((await subir(c, 'consultor')).statusCode, 403);
});

test('la descarga entrega el archivo con cabeceras que impiden interpretarlo', async () => {
  const c = await escena();
  await subir(c, 'apoyo');
  const r = await c.pide('apoyo', 'GET', '/evidencias/1/archivo');
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.match(r.headers['content-disposition'], /foto-atencion\.png/);
  assert.ok(Buffer.isBuffer(r.cuerpo) ? r.cuerpo.length > 0 : String(r.cuerpo).length > 0);

  // sin sesión no se entrega nada
  assert.equal((await c.llamar('GET', '/evidencias/1/archivo', {})).statusCode, 401);
});

test('la aprueba un tercero, nunca quien la subió, y eso verifica la gestión', async () => {
  const c = await escena();
  await subir(c, 'apoyo');

  // el funcionario no puede aprobar: no tiene el permiso de revisión
  assert.equal((await c.pide('apoyo', 'PUT', '/evidencias/1/revision', { estado: 'Aprobada' })).statusCode, 403);

  // antes de aprobar, la gestión no está verificada
  const antes = c.db.sqlite.prepare('SELECT imagen_verificada, evidencias_aprobadas FROM gestiones WHERE id_gestion = ?').get(c.idGestion);
  assert.equal(Number(antes.imagen_verificada), 0);

  // rechazar exige motivo
  assert.equal((await c.pide('delegado', 'PUT', '/evidencias/1/revision', { estado: 'Rechazada' })).statusCode, 400);
  // y un estado inventado no se acepta
  assert.equal((await c.pide('delegado', 'PUT', '/evidencias/1/revision', { estado: 'Aprobadísima' })).statusCode, 400);

  const ok = await c.pide('delegado', 'PUT', '/evidencias/1/revision', { estado: 'Aprobada' });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.cuerpo.data.estado, 'Aprobada');
  assert.equal(ok.cuerpo.data.revisor, 'Hernán Castillo Pérez');

  const despues = c.db.sqlite.prepare('SELECT imagen_verificada, evidencias_aprobadas, verificado_por FROM gestiones WHERE id_gestion = ?').get(c.idGestion);
  assert.equal(Number(despues.imagen_verificada), 1);
  assert.equal(Number(despues.evidencias_aprobadas), 1);
  assert.equal(Number(despues.verificado_por), c.u.delegado.id);
});

test('quien subió la evidencia no puede revisar la suya aunque tenga el permiso', async () => {
  const c = await escena();
  // el delegado sube una evidencia a una gestión de la delegación
  const suya = await c.pide('delegado', 'POST', '/evidencias', { id_gestion: c.idGestion, nombre: 'propia.png', tipo: 'image/png', datos: PNG });
  assert.equal(suya.statusCode, 201);
  const r = await c.pide('delegado', 'PUT', `/evidencias/${suya.cuerpo.data.id}/revision`, { estado: 'Aprobada' });
  assert.equal(r.statusCode, 403);
  assert.match(r.cuerpo.message, /subiste t[úu]/i);
});

test('rechazar deja el motivo y no verifica la gestión', async () => {
  const c = await escena();
  await subir(c, 'apoyo');
  const r = await c.pide('delegado', 'PUT', '/evidencias/1/revision', { estado: 'Rechazada', observacion: 'La foto no permite identificar la atención.' });
  assert.equal(r.statusCode, 200);
  assert.equal(r.cuerpo.data.estado, 'Rechazada');
  assert.equal(r.cuerpo.data.observacion_revision, 'La foto no permite identificar la atención.');
  const g = c.db.sqlite.prepare('SELECT imagen_verificada FROM gestiones WHERE id_gestion = ?').get(c.idGestion);
  assert.equal(Number(g.imagen_verificada), 0);
});

test('eliminar: la propia pendiente sí; una ya aprobada solo la jefatura', async () => {
  const c = await escena();
  await subir(c, 'apoyo');
  const fila = c.db.sqlite.prepare('SELECT archivo FROM evidencias WHERE id_evidencia = 1').get();

  await c.pide('delegado', 'PUT', '/evidencias/1/revision', { estado: 'Aprobada' });
  // aprobada: el funcionario ya no puede quitarla, porque respalda un puntaje
  const no = await c.pide('apoyo', 'DELETE', '/evidencias/1');
  assert.equal(no.statusCode, 409);

  const si = await c.pide('delegado', 'DELETE', '/evidencias/1');
  assert.equal(si.statusCode, 200);
  assert.ok(!fs.existsSync(path.join(TMP, fila.archivo)), 'el archivo se borra del disco');
  // y la gestión deja de estar verificada
  const g = c.db.sqlite.prepare('SELECT imagen_verificada, evidencias_aprobadas FROM gestiones WHERE id_gestion = ?').get(c.idGestion);
  assert.equal(Number(g.imagen_verificada), 0);
  assert.equal(Number(g.evidencias_aprobadas), 0);
});

test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });
