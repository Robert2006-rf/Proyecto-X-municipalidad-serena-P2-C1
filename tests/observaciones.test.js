'use strict';
// Observaciones levantadas en la revisión del 17 de noviembre:
//   · derivación automática al tubo con los datos del solicitante y un plazo
//   · avisar si el vecino atendido tiene un cargo en alguna organización
//   · poder consultar el semáforo de otro trimestre desde la barra superior
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevo } = require('./helpers/entorno');
const { main } = require('../scripts/preparar-demo');
const preparar = require('../scripts/preparar-matriz');
const { hoyChile, sumarDias } = require('../src/utils/fechas');

const CLAVE = 'Demo2026x';
const silencio = () => {};

async function escena() {
  const c = await nuevo();
  await main({ aplicar: true, forzar: false, claveDemo: CLAVE }, silencio);
  await preparar.main({ aplicar: true, claveDemo: CLAVE, datosDemo: false }, silencio);
  c.hoy = hoyChile();
  c.db.sqlite.prepare('UPDATE periodos SET fecha_inicio = ?, fecha_fin = ?').run(sumarDias(c.hoy, -60), sumarDias(c.hoy, 60));
  c.u = {};
  for (const k of ['apoyo', 'delegado', 'coordinador']) {
    const r = await c.login(`${k}@demo.sgr.cl`, CLAVE);
    c.u[k] = { token: r.cuerpo.token, id: r.cuerpo.user.id };
  }
  c.pide = (q, metodo, ruta, body) => c.llamar(metodo, ruta, { token: c.u[q].token, body });
  c.item = cod => c.db.sqlite.prepare('SELECT id_item FROM items_metas WHERE codigo = ?').get(cod).id_item;
  return c;
}

// ─── Derivación automática al tubo ───────────────────────────────────────────

test('al derivar al tubo se arrastran solicitante, RUT, ámbito y un plazo de compromiso', async () => {
  const c = await escena();
  const g = await c.pide('apoyo', 'POST', '/gestiones', {
    fecha_gestion: c.hoy, actividad: 'Solicita retiro de escombros', id_item: c.item('ATN-USU'),
    contacto_nombre: 'Camila Rojas', contacto_telefono: '+56912345678', contacto_rut: '12345678-5',
    ingreso_tubo: 1
  });
  assert.equal(g.statusCode, 201);
  assert.match(g.cuerpo.tubo, /^TUB-\d{5}$/);

  const t = c.db.sqlite.prepare('SELECT * FROM tubo WHERE id_gestion = ?').get(g.cuerpo.id);
  assert.equal(t.titulo, 'Solicita retiro de escombros');
  assert.equal(t.solicitante, 'Camila Rojas (12345678-5)');   // no se pierde a quién se le respondió
  assert.equal(t.ambito, 'EXT');                              // atendió a un vecino, no es trabajo interno
  assert.equal(t.estado, 'Ingresado');
  assert.equal(t.fecha_compromiso, sumarDias(c.hoy, 7));      // un compromiso sin plazo no se puede seguir
  assert.match(t.avance, /Derivado autom/);
});

test('una gestión sin vecino se deriva como trabajo interno', async () => {
  const c = await escena();
  const g = await c.pide('apoyo', 'POST', '/gestiones', {
    fecha_gestion: c.hoy, actividad: 'Informe mensual de inventario', id_item: c.item('INF-INV'), ingreso_tubo: 1
  });
  assert.equal(g.statusCode, 201);
  const t = c.db.sqlite.prepare('SELECT ambito, solicitante FROM tubo WHERE id_gestion = ?').get(g.cuerpo.id);
  assert.equal(t.ambito, 'INT');
  assert.equal(t.solicitante, 'Sin identificar');
});

test('derivar dos veces la misma gestión no duplica el compromiso', async () => {
  const c = await escena();
  const g = await c.pide('apoyo', 'POST', '/gestiones', {
    fecha_gestion: c.hoy, actividad: 'Solicita poda de árbol', id_item: c.item('ATN-USU'),
    contacto_nombre: 'Camila Rojas', contacto_telefono: '+56912345678', contacto_rut: '12345678-5', ingreso_tubo: 1
  });
  const otra = await c.pide('apoyo', 'PUT', `/gestiones/${g.cuerpo.id}`, { ingreso_tubo: 1 });
  assert.equal(otra.statusCode, 200);
  const n = c.db.sqlite.prepare('SELECT COUNT(*) AS n FROM tubo WHERE id_gestion = ?').get(g.cuerpo.id).n;
  assert.equal(Number(n), 1);
});

// ─── ¿El vecino tiene cargo? ─────────────────────────────────────────────────

test('al escribir el RUT se avisa si el vecino tiene un cargo en una organización', async () => {
  const c = await escena();
  const org = (await c.pide('delegado', 'POST', '/organizaciones', { nombre: 'Junta de Vecinos El Milagro', territorio: 'CENTRO' })).cuerpo.id;
  assert.equal((await c.pide('delegado', 'POST', '/directiva', {
    id_organizacion: org, cargo: 'Presidente', nombre: 'Camila Rojas', rut: '12345678-5', telefono: '+56912345678'
  })).statusCode, 201);

  const con = await c.pide('apoyo', 'GET', '/lookup/vecino?rut=12.345.678-5');   // con puntos, igual lo encuentra
  assert.equal(con.statusCode, 200);
  assert.equal(con.cuerpo.data.rut, '12345678-5');
  assert.equal(con.cuerpo.data.nombre, 'Camila Rojas');
  assert.equal(con.cuerpo.data.cargos.length, 1);
  assert.equal(con.cuerpo.data.cargos[0].cargo, 'Presidente');
  assert.equal(con.cuerpo.data.cargos[0].organizacion, 'Junta de Vecinos El Milagro');
  assert.equal(con.cuerpo.data.cargos[0].territorio, 'CENTRO');

  // un vecino cualquiera no trae cargos, y no es un error
  const sin = await c.pide('apoyo', 'GET', '/lookup/vecino?rut=11111111-1');
  assert.equal(sin.statusCode, 200);
  assert.deepEqual(sin.cuerpo.data.cargos, []);

  // un RUT mal escrito tampoco rompe el formulario
  assert.equal((await c.pide('apoyo', 'GET', '/lookup/vecino?rut=no-es-rut')).statusCode, 200);

  // una directiva dada de baja deja de avisarse
  c.db.sqlite.prepare("UPDATE organizacion_directiva SET estado = 'Inactivo'").run();
  assert.deepEqual((await c.pide('apoyo', 'GET', '/lookup/vecino?rut=12345678-5')).cuerpo.data.cargos, []);
});

// ─── Cambio de trimestre ─────────────────────────────────────────────────────

test('la barra superior ofrece los trimestres y el semáforo responde al elegido', async () => {
  const c = await escena();
  // un trimestre anterior, ya cerrado en el calendario pero activo como registro
  c.db.sqlite.prepare("INSERT INTO periodos (nombre, fecha_inicio, fecha_fin, tope_item, tope_total, minimo_cumplimiento, max_gestiones_dia, cierre_dia_semana, estado) VALUES (?, ?, ?, 1.20, 1.50, 0.80, 7, 2, 'Activo')")
    .run('3.º Trimestre 2026', sumarDias(c.hoy, -250), sumarDias(c.hoy, -160));

  const r = await c.pide('apoyo', 'GET', '/periodo-vigente');
  assert.equal(r.statusCode, 200);
  assert.equal(r.cuerpo.periodos.length, 2, 'el selector ofrece los dos trimestres');
  assert.equal(r.cuerpo.data.vigente, true, 'por defecto responde el trimestre en curso');
  const anterior = r.cuerpo.periodos.find(p => !p.vigente);
  assert.ok(anterior, 'el trimestre pasado aparece en la lista');

  // al pedir el anterior, se responde sobre ese y se marca como no vigente
  const otro = await c.pide('apoyo', 'GET', `/periodo-vigente?periodo=${anterior.id}`);
  assert.equal(otro.cuerpo.data.id, anterior.id);
  assert.equal(otro.cuerpo.data.vigente, false);
  assert.equal(otro.cuerpo.data.objetivo, 1, 'un trimestre terminado exige el 100 %');

  // el semáforo y el equipo también responden sobre el trimestre pedido
  const sem = await c.pide('apoyo', 'GET', `/semaforo?periodo=${anterior.id}`);
  assert.equal(sem.statusCode, 200);
  assert.equal(sem.cuerpo.periodo.id, anterior.id);
  const eq = await c.pide('delegado', 'GET', `/semaforo/equipo?periodo=${anterior.id}`);
  assert.equal(eq.statusCode, 200);
  assert.equal(eq.cuerpo.periodo.id, anterior.id);

  // un período inexistente no devuelve datos de otro
  assert.equal((await c.pide('apoyo', 'GET', '/periodo-vigente?periodo=9999')).cuerpo.data, null);
});
