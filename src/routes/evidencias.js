'use strict';

// Evidencias: subir un archivo de respaldo a una gestión o a un compromiso del tubo,
// listarlas, descargarlas y que la jefatura las apruebe o las rechace.
//
// El archivo nunca se sirve como estático: se entrega por /evidencias/:id/archivo,
// que valida sesión, permiso y alcance de delegación antes de leer el disco.

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authRequired, requirePermiso } = require('../middleware/auth');
const { puede } = require('../config/permisos');
const { guardar, leer, borrar, MAX_BYTES, TIPOS_TEXTO } = require('../services/evidencias');

const falla = (res, err, msg) => { console.error(err); res.status(500).json({ status: 'error', message: msg }); };
const malo = (res, msg, codigo = 400) => res.status(codigo).json({ status: 'error', message: msg });
const idValido = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const veEquipo = auth => puede(auth.permisos, 'equipo', 'ver');
const pad = n => `EVI-${String(n).padStart(5, '0')}`;

const SELECT = `SELECT e.id_evidencia AS id, e.codigo, e.id_gestion, e.id_tubo, e.nombre_archivo, e.tipo, e.tamano,
    e.descripcion, e.estado, e.observacion_revision, e.fecha_revision, e.created_at,
    e.id_subido_por, u.nombre AS subido_por, e.id_revisor, r.nombre AS revisor,
    g.codigo AS gestion_codigo, t.codigo AS tubo_codigo
  FROM evidencias e
    JOIN usuarios u ON u.id_usuario = e.id_subido_por
    LEFT JOIN usuarios r ON r.id_usuario = e.id_revisor
    LEFT JOIN gestiones g ON g.id_gestion = e.id_gestion
    LEFT JOIN tubo t ON t.id_tubo = e.id_tubo`;

// Alcance: siempre dentro de la delegación activa; quien no ve al equipo, solo ve lo suyo.
function dondeAlcance(auth) {
  if (!auth.delegacion) return null;
  const where = ['e.id_delegacion = ?'];
  const params = [auth.delegacion.id];
  if (!veEquipo(auth)) { where.push('e.id_subido_por = ?'); params.push(auth.usuario.id); }
  return { where: where.join(' AND '), params };
}

// Recuenta las evidencias aprobadas de una gestión y marca la imagen como verificada.
// La aprobación de la evidencia ES la verificación que ya existía en el módulo de gestiones.
async function recontar(idGestion, idRevisor) {
  if (!idGestion) return;
  const [n] = await db.query("SELECT COUNT(*) AS n FROM evidencias WHERE id_gestion = ? AND estado = 'Aprobada'", [idGestion]);
  const aprobadas = Number(n[0].n);
  await db.query(
    'UPDATE gestiones SET evidencias_aprobadas = ?, imagen_verificada = ?, verificado_por = ?, fecha_verificacion = ? WHERE id_gestion = ?',
    [aprobadas, aprobadas > 0 ? 1 : 0, aprobadas > 0 ? idRevisor : null, aprobadas > 0 ? new Date() : null, idGestion]
  );
}

// ─── Listado ─────────────────────────────────────────────────────────────────
router.get('/evidencias', authRequired, requirePermiso('evidencias', 'ver'), async (req, res) => {
  try {
    const a = dondeAlcance(req.auth);
    if (!a) return malo(res, 'Necesitas una delegación activa para ver evidencias.', 409);
    const where = [a.where], params = [...a.params];
    const idG = idValido(req.query.id_gestion), idT = idValido(req.query.id_tubo);
    if (idG) { where.push('e.id_gestion = ?'); params.push(idG); }
    if (idT) { where.push('e.id_tubo = ?'); params.push(idT); }
    if (['Pendiente', 'Aprobada', 'Rechazada'].includes(req.query.estado)) { where.push('e.estado = ?'); params.push(req.query.estado); }
    const [filas] = await db.query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY e.id_evidencia DESC LIMIT 200`, params);
    res.json({ status: 'success', data: filas, maxBytes: MAX_BYTES, tipos: TIPOS_TEXTO });
  } catch (err) { falla(res, err, 'Error al listar las evidencias.'); }
});

// ─── Subida ──────────────────────────────────────────────────────────────────
router.post('/evidencias', authRequired, requirePermiso('evidencias', 'crear'), async (req, res) => {
  try {
    const auth = req.auth;
    if (!auth.delegacion) return malo(res, 'Necesitas una delegación activa para subir evidencias.', 409);
    const idG = idValido(req.body.id_gestion), idT = idValido(req.body.id_tubo);
    if ((idG && idT) || (!idG && !idT)) return malo(res, 'Indica a qué respalda la evidencia: una gestión o un compromiso del tubo, no ambos.');

    // La evidencia solo puede colgar de algo que el usuario alcanza a ver.
    let idDelegacion;
    if (idG) {
      const [g] = await db.query('SELECT id_delegacion, id_responsable FROM gestiones WHERE id_gestion = ?', [idG]);
      if (!g.length || Number(g[0].id_delegacion) !== auth.delegacion.id) return malo(res, 'La gestión no existe en tu delegación.', 404);
      if (Number(g[0].id_responsable) !== auth.usuario.id && !veEquipo(auth)) return malo(res, 'Solo puedes adjuntar evidencias a tus propias gestiones.', 403);
      idDelegacion = Number(g[0].id_delegacion);
    } else {
      const [t] = await db.query('SELECT id_delegacion FROM tubo WHERE id_tubo = ?', [idT]);
      if (!t.length || Number(t[0].id_delegacion) !== auth.delegacion.id) return malo(res, 'El compromiso no existe en tu delegación.', 404);
      idDelegacion = Number(t[0].id_delegacion);
    }

    const r = guardar({ datos: req.body.datos, nombre: req.body.nombre, tipo: req.body.tipo });
    if (r.error) return malo(res, r.error, 422);

    const desc = String(req.body.descripcion || '').trim().slice(0, 255) || null;
    try {
      const [ins] = await db.query(
        `INSERT INTO evidencias (codigo, id_gestion, id_tubo, nombre_archivo, archivo, tipo, tamano, descripcion, estado, id_delegacion, id_subido_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?, ?)`,
        [pad(0), idG, idT, r.nombre, r.archivo, r.tipo, r.tamano, desc, idDelegacion, auth.usuario.id]
      );
      await db.query('UPDATE evidencias SET codigo = ? WHERE id_evidencia = ?', [pad(ins.insertId), ins.insertId]);
      const [fila] = await db.query(`${SELECT} WHERE e.id_evidencia = ?`, [ins.insertId]);
      res.status(201).json({ status: 'success', message: `Evidencia ${pad(ins.insertId)} adjuntada. Queda pendiente de aprobación.`, data: fila[0] });
    } catch (e) {
      borrar(r.archivo);   // si no se pudo registrar, no dejamos el archivo huérfano en disco
      throw e;
    }
  } catch (err) { falla(res, err, 'Error al adjuntar la evidencia.'); }
});

// ─── Descarga ────────────────────────────────────────────────────────────────
router.get('/evidencias/:id/archivo', authRequired, requirePermiso('evidencias', 'ver'), async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return malo(res, 'Identificador inválido.');
    const a = dondeAlcance(req.auth);
    if (!a) return malo(res, 'Necesitas una delegación activa.', 409);
    const [f] = await db.query(`SELECT e.archivo, e.nombre_archivo, e.tipo FROM evidencias e WHERE e.id_evidencia = ? AND ${a.where}`, [id, ...a.params]);
    if (!f.length) return malo(res, 'Evidencia no encontrada.', 404);
    const buf = leer(f[0].archivo);
    if (!buf) return malo(res, 'El archivo ya no está disponible en el servidor.', 404);
    res.set({
      'Content-Type': f[0].tipo,
      // inline para poder mirarla en pantalla; el nombre va entre comillas y saneado.
      'Content-Disposition': `inline; filename="${String(f[0].nombre_archivo).replace(/["\r\n]/g, '')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'",
      'Cache-Control': 'private, max-age=300'
    });
    res.send(buf);
  } catch (err) { falla(res, err, 'Error al entregar el archivo.'); }
});

// ─── Revisión: aprobar o rechazar ────────────────────────────────────────────
router.put('/evidencias/:id/revision', authRequired, requirePermiso('evidencias', 'editar'), async (req, res) => {
  try {
    const auth = req.auth;
    const id = idValido(req.params.id);
    if (!id) return malo(res, 'Identificador inválido.');
    const estado = req.body.estado;
    if (!['Aprobada', 'Rechazada'].includes(estado)) return malo(res, 'El estado debe ser Aprobada o Rechazada.');
    const observacion = String(req.body.observacion || '').trim().slice(0, 255) || null;
    if (estado === 'Rechazada' && !observacion) return malo(res, 'Para rechazar una evidencia hay que indicar el motivo.');
    if (!auth.delegacion) return malo(res, 'Necesitas una delegación activa.', 409);

    const [f] = await db.query('SELECT id_evidencia, id_gestion, id_subido_por, id_delegacion, estado FROM evidencias WHERE id_evidencia = ?', [id]);
    if (!f.length || Number(f[0].id_delegacion) !== auth.delegacion.id) return malo(res, 'Evidencia no encontrada.', 404);
    // Nadie aprueba su propia evidencia: la revisión la hace un tercero.
    if (Number(f[0].id_subido_por) === auth.usuario.id) return malo(res, 'No puedes revisar una evidencia que subiste tú.', 403);

    await db.query('UPDATE evidencias SET estado = ?, observacion_revision = ?, id_revisor = ?, fecha_revision = ? WHERE id_evidencia = ?',
      [estado, observacion, auth.usuario.id, new Date(), id]);
    await recontar(f[0].id_gestion, auth.usuario.id);
    const [fila] = await db.query(`${SELECT} WHERE e.id_evidencia = ?`, [id]);
    res.json({ status: 'success', message: `Evidencia ${fila[0].codigo} ${estado.toLowerCase()}.`, data: fila[0] });
  } catch (err) { falla(res, err, 'Error al revisar la evidencia.'); }
});

// ─── Eliminación ─────────────────────────────────────────────────────────────
router.delete('/evidencias/:id', authRequired, requirePermiso('evidencias', 'eliminar'), async (req, res) => {
  try {
    const auth = req.auth;
    const id = idValido(req.params.id);
    if (!id) return malo(res, 'Identificador inválido.');
    if (!auth.delegacion) return malo(res, 'Necesitas una delegación activa.', 409);
    const [f] = await db.query('SELECT id_evidencia, id_gestion, archivo, id_subido_por, id_delegacion, estado FROM evidencias WHERE id_evidencia = ?', [id]);
    if (!f.length || Number(f[0].id_delegacion) !== auth.delegacion.id) return malo(res, 'Evidencia no encontrada.', 404);
    const propia = Number(f[0].id_subido_por) === auth.usuario.id;
    if (!propia && !veEquipo(auth)) return malo(res, 'Solo puedes eliminar las evidencias que subiste tú.', 403);
    // Una evidencia ya aprobada respalda un puntaje: solo la jefatura puede quitarla.
    if (f[0].estado === 'Aprobada' && !veEquipo(auth)) return malo(res, 'Esa evidencia ya fue aprobada y respalda un puntaje: pídele a tu jefatura que la elimine.', 409);

    await db.query('DELETE FROM evidencias WHERE id_evidencia = ?', [id]);
    borrar(f[0].archivo);
    await recontar(f[0].id_gestion, auth.usuario.id);
    res.json({ status: 'success', message: 'Evidencia eliminada.' });
  } catch (err) { falla(res, err, 'Error al eliminar la evidencia.'); }
});

module.exports = router;
