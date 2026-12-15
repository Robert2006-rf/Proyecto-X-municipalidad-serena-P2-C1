'use strict';

// Guardado y lectura de los archivos de evidencia.
//
// Decisiones de seguridad (documentadas en el informe, sección 6):
//  · El archivo llega como base64 dentro del JSON y NUNCA se confía en lo que el
//    cliente declara: se comprueban los primeros bytes del archivo contra el tipo
//    declarado, de modo que un .php renombrado a .jpg no pasa.
//  · Se acepta solo una lista blanca de tipos (foto y PDF). Todo lo demás se rechaza.
//  · El nombre con que se guarda en disco es aleatorio, no el que envió el usuario:
//    así el nombre original no puede provocar escritura fuera de la carpeta
//    (../../etc/passwd) ni sobrescribir otro archivo.
//  · Los archivos viven fuera de src/public, así que el servidor web no los sirve
//    como estáticos: solo se entregan por un endpoint que valida sesión y alcance.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CARPETA = process.env.EVIDENCIAS_DIR
  ? path.resolve(process.env.EVIDENCIAS_DIR)
  : path.join(__dirname, '..', '..', 'uploads', 'evidencias');

const MAX_BYTES = Number(process.env.EVIDENCIAS_MAX_BYTES || 5 * 1024 * 1024);   // 5 MB

// Tipo aceptado → extensión y firma esperada en los primeros bytes del archivo.
const TIPOS = {
  'image/jpeg': { ext: '.jpg', firma: b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  'image/png': { ext: '.png', firma: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) },
  'image/webp': { ext: '.webp', firma: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  'application/pdf': { ext: '.pdf', firma: b => b.subarray(0, 5).toString('latin1') === '%PDF-' }
};
const TIPOS_TEXTO = 'JPG, PNG, WEBP o PDF';

const err = mensaje => ({ error: mensaje });

// Deja el nombre que mostramos al usuario sin rutas ni caracteres de control.
function nombreSeguro(nombre) {
  const limpio = String(nombre || 'evidencia')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\\/]/g, '-')
    .replace(/\.{2,}/g, '.')
    .trim();
  return (limpio || 'evidencia').slice(0, 255);
}

function asegurarCarpeta() {
  if (!fs.existsSync(CARPETA)) fs.mkdirSync(CARPETA, { recursive: true });
}

// Valida y escribe el archivo. Devuelve { archivo, nombre, tipo, tamano } o { error }.
function guardar({ datos, nombre, tipo }) {
  const declarado = String(tipo || '').toLowerCase().trim();
  const def = TIPOS[declarado];
  if (!def) return err(`Tipo de archivo no permitido. Solo se aceptan ${TIPOS_TEXTO}.`);

  const base64 = String(datos || '').replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!base64) return err('No llegó el contenido del archivo.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return err('El contenido del archivo no es base64 válido.');
  // 4 caracteres base64 son 3 bytes: se descarta antes de decodificar lo que ya se pasa del tope.
  if (Math.floor(base64.length / 4) * 3 > MAX_BYTES + 3) return err(`El archivo supera el máximo de ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);

  let buf;
  try { buf = Buffer.from(base64, 'base64'); } catch { return err('No se pudo leer el contenido del archivo.'); }
  if (!buf.length) return err('El archivo está vacío.');
  if (buf.length > MAX_BYTES) return err(`El archivo supera el máximo de ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`);
  if (buf.length < 12) return err('El archivo está incompleto o dañado.');
  if (!def.firma(buf)) return err(`El contenido no corresponde a un archivo ${declarado}. Vuelve a adjuntarlo.`);

  asegurarCarpeta();
  const archivo = crypto.randomBytes(16).toString('hex') + def.ext;
  try {
    fs.writeFileSync(path.join(CARPETA, archivo), buf, { mode: 0o640, flag: 'wx' });
  } catch (e) {
    return err('No se pudo guardar el archivo en el servidor.');
  }
  return { archivo, nombre: nombreSeguro(nombre), tipo: declarado, tamano: buf.length };
}

// Ruta en disco de un archivo ya guardado. null si el nombre no es uno de los nuestros.
function rutaDe(archivo) {
  const n = String(archivo || '');
  if (!/^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/.test(n)) return null;   // nunca se construye con datos del usuario
  return path.join(CARPETA, n);
}

function leer(archivo) {
  const ruta = rutaDe(archivo);
  if (!ruta || !fs.existsSync(ruta)) return null;
  return fs.readFileSync(ruta);
}

function borrar(archivo) {
  const ruta = rutaDe(archivo);
  if (ruta && fs.existsSync(ruta)) { try { fs.unlinkSync(ruta); } catch { /* el registro igual se elimina */ } }
}

module.exports = { guardar, leer, borrar, rutaDe, CARPETA, MAX_BYTES, TIPOS, TIPOS_TEXTO, nombreSeguro };
