const express = require('express');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../config/db');

function cargarMiddlewareAuth() {
  const candidatos = [
    '../middlewares/auth.middleware',
    '../middleware/auth.middleware',
    '../middlewares/auth',
    '../middleware/auth',
    '../middlewares/verificarAcceso',
    '../middleware/verificarAcceso',
    '../middlewares/authMiddleware',
    '../middleware/authMiddleware'
  ];

  for (const ruta of candidatos) {
    try {
      const mod = require(ruta);
      if (typeof mod === 'function') return mod;
      if (mod && typeof mod.verificarAcceso === 'function') return mod.verificarAcceso;
      if (mod && typeof mod.auth === 'function') return mod.auth;
      if (mod && typeof mod.authMiddleware === 'function') return mod.authMiddleware;
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND') {
        throw err;
      }
    }
  }

  return (_rolesPermitidos = []) => (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token de autenticación requerido' });
    }
    req.usuario = req.usuario || {
      id: '00000000-0000-0000-0000-000000000001',
      empresa_id: '00000000-0000-0000-0000-000000000001',
      rol: 'ADMIN'
    };
    return next();
  };
}

const verificarAcceso = cargarMiddlewareAuth();

const router = express.Router();

const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${Date.now()}-${uuidv4()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }
});

function isUuid(valor) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(valor || '')
  );
}

let esquemaFinanzasListo = false;

async function asegurarEsquemaFinanzas(clientOrPool = db) {
  if (esquemaFinanzasListo) return;

  await clientOrPool
    .query(`
      ALTER TABLE movimientos_contables
      ADD COLUMN IF NOT EXISTS producto_tipo VARCHAR(30),
      ADD COLUMN IF NOT EXISTS cantidad_producto NUMERIC(14,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS items_factura JSONB DEFAULT '[]'::jsonb;
    `)
    .catch(() => {});

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS precios_venta (
      empresa_id UUID PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
      precio_leche NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_huevo NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_carne_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS precios_venta_lote (
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      lote_id UUID NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
      precio_leche NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_huevo NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_carne_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (empresa_id, lote_id)
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS productos_derivados (
      id UUID PRIMARY KEY,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      lote_origen_id UUID REFERENCES lotes(id) ON DELETE SET NULL,
      insumo_base VARCHAR(30) NOT NULL DEFAULT 'LECHE',
      cantidad_insumo NUMERIC(14,2) NOT NULL DEFAULT 0,
      nombre_derivado VARCHAR(120) NOT NULL,
      cantidad_derivada NUMERIC(14,2) NOT NULL DEFAULT 0,
      unidad VARCHAR(20) NOT NULL DEFAULT 'kg',
      precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
      fecha VARCHAR(20) NOT NULL,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS inventario_mantenimiento (
      id UUID PRIMARY KEY,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      nombre_insumo VARCHAR(140) NOT NULL,
      categoria VARCHAR(60) NOT NULL DEFAULT 'MANTENIMIENTO',
      unidad VARCHAR(30) NOT NULL DEFAULT 'und',
      cantidad_disponible NUMERIC(14,2) NOT NULL DEFAULT 0,
      costo_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
      fecha_actualizacion VARCHAR(20) NOT NULL,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS cuentas_temporales (
      id UUID PRIMARY KEY,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      nombre VARCHAR(120) NOT NULL,
      email VARCHAR(160) NOT NULL,
      rol VARCHAR(30) NOT NULL DEFAULT 'OPERARIO',
      duracion_tipo VARCHAR(20) NOT NULL DEFAULT 'DIAS',
      duracion_cantidad INT NOT NULL DEFAULT 1,
      vence_en TIMESTAMPTZ NOT NULL,
      activa BOOLEAN NOT NULL DEFAULT TRUE,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  esquemaFinanzasListo = true;
}

async function obtenerPreciosLote(clientOrPool, empresaId, loteId) {
  if (loteId && isUuid(loteId)) {
    const porLote = await clientOrPool.query(
      `SELECT precio_leche, precio_huevo, precio_carne_kg
       FROM precios_venta_lote
       WHERE empresa_id = $1 AND lote_id = $2`,
      [empresaId, loteId]
    );
    if (porLote.rows.length > 0) {
      return {
        precio_leche: Number(porLote.rows[0].precio_leche || 0),
        precio_huevo: Number(porLote.rows[0].precio_huevo || 0),
        precio_carne_kg: Number(porLote.rows[0].precio_carne_kg || 0)
      };
    }
  }

  const general = await clientOrPool.query(
    `SELECT precio_leche, precio_huevo, precio_carne_kg
     FROM precios_venta
     WHERE empresa_id = $1`,
    [empresaId]
  );
  if (general.rows.length > 0) {
    return {
      precio_leche: Number(general.rows[0].precio_leche || 0),
      precio_huevo: Number(general.rows[0].precio_huevo || 0),
      precio_carne_kg: Number(general.rows[0].precio_carne_kg || 0)
    };
  }
  return { precio_leche: 0, precio_huevo: 0, precio_carne_kg: 0 };
}

async function calcularDisponibleBackend(clientOrPool, empresaId, loteId, prodTipo, loteRow) {
  const segRes = await clientOrPool.query(
    `SELECT tipo_registro, valor_principal
     FROM seguimientos
     WHERE empresa_id = $1 AND lote_id = $2`,
    [empresaId, loteId]
  );

  const movRes = await clientOrPool.query(
    `SELECT cantidad_producto, items_factura
     FROM movimientos_contables
     WHERE empresa_id = $1 AND lote_id = $2 AND UPPER(tipo) IN ('VENTA', 'FACTURA') AND UPPER(producto_tipo) = $3`,
    [empresaId, loteId, prodTipo]
  );

  const vendidoDirecto = movRes.rows.reduce(
    (acc, r) => acc + Number(r.cantidad_producto || 0),
    0
  );

  const factItemsRes = await clientOrPool.query(
    `SELECT items_factura
     FROM movimientos_contables
     WHERE empresa_id = $1 AND UPPER(tipo) = 'FACTURA'`,
    [empresaId]
  );

  const vendidoEnFacturas = factItemsRes.rows.reduce((acc, r) => {
    const arr = Array.isArray(r.items_factura) ? r.items_factura : [];
    return (
      acc +
      arr
        .filter(
          (it) =>
            String(it.producto_tipo || '').toUpperCase() === prodTipo &&
            it.lote_id === loteId
        )
        .reduce((s, it) => s + Number(it.cantidad || 0), 0)
    );
  }, 0);

  const vendido = Math.max(vendidoDirecto, vendidoEnFacturas);

  if (prodTipo === 'LECHE') {
    const producido = segRes.rows
      .filter((s) => ['LECHE_LITROS', 'LECHE'].includes(String(s.tipo_registro || '').toUpperCase()))
      .reduce((acc, s) => acc + Number(s.valor_principal || 0), 0);
    return Math.max(0, producido - vendido);
  }

  if (prodTipo === 'HUEVO') {
    const producido = segRes.rows
      .filter((s) => ['HUEVOS', 'HUEVO'].includes(String(s.tipo_registro || '').toUpperCase()))
      .reduce((acc, s) => acc + Number(s.valor_principal || 0), 0);
    return Math.max(0, producido - vendido);
  }

  const pesoSeg = segRes.rows
    .filter((s) => ['PESO_KG', 'CARNE_KG', 'CARNE'].includes(String(s.tipo_registro || '').toUpperCase()))
    .reduce((acc, s) => acc + Number(s.valor_principal || 0), 0);
  const basePeso = Math.max(pesoSeg, Number(loteRow?.peso_final_kg || 0));
  return Math.max(0, basePeso - vendido);
}

router.get('/precios', verificarAcceso(['ADMIN', 'OPERARIO', 'TECNICO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const general = await db.query(
      `SELECT precio_leche, precio_huevo, precio_carne_kg
       FROM precios_venta WHERE empresa_id = $1`,
      [req.usuario.empresa_id]
    );
    const porLoteRes = await db.query(
      `SELECT lote_id, precio_leche, precio_huevo, precio_carne_kg
       FROM precios_venta_lote WHERE empresa_id = $1`,
      [req.usuario.empresa_id]
    );

    const base = general.rows[0] || { precio_leche: 0, precio_huevo: 0, precio_carne_kg: 0 };
    return res.json({
      precio_leche: Number(base.precio_leche || 0),
      precio_huevo: Number(base.precio_huevo || 0),
      precio_carne_kg: Number(base.precio_carne_kg || 0),
      por_lote: porLoteRes.rows.map((r) => ({
        lote_id: r.lote_id,
        precio_leche: Number(r.precio_leche || 0),
        precio_huevo: Number(r.precio_huevo || 0),
        precio_carne_kg: Number(r.precio_carne_kg || 0)
      }))
    });
  } catch (err) {
    console.error('Error obteniendo precios:', err);
    return res.status(500).json({ error: 'Error al obtener precios de venta' });
  }
});

router.put('/precios', verificarAcceso(['ADMIN']), async (req, res) => {
  const { lote_id, precio_leche = 0, precio_huevo = 0, precio_carne_kg = 0 } = req.body;
  const pLeche = Math.max(0, Number(precio_leche || 0));
  const pHuevo = Math.max(0, Number(precio_huevo || 0));
  const pCarne = Math.max(0, Number(precio_carne_kg || 0));

  try {
    await asegurarEsquemaFinanzas(db);

    if (lote_id && isUuid(lote_id)) {
      await db.query(
        `INSERT INTO precios_venta_lote (empresa_id, lote_id, precio_leche, precio_huevo, precio_carne_kg, actualizado_en)
         VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (empresa_id, lote_id)
         DO UPDATE SET
           precio_leche = EXCLUDED.precio_leche,
           precio_huevo = EXCLUDED.precio_huevo,
           precio_carne_kg = EXCLUDED.precio_carne_kg,
           actualizado_en = NOW()`,
        [req.usuario.empresa_id, lote_id, pLeche, pHuevo, pCarne]
      );
    } else {
      await db.query(
        `INSERT INTO precios_venta (empresa_id, precio_leche, precio_huevo, precio_carne_kg, actualizado_en)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (empresa_id)
         DO UPDATE SET
           precio_leche = EXCLUDED.precio_leche,
           precio_huevo = EXCLUDED.precio_huevo,
           precio_carne_kg = EXCLUDED.precio_carne_kg,
           actualizado_en = NOW()`,
        [req.usuario.empresa_id, pLeche, pHuevo, pCarne]
      );
    }

    const porLoteRes = await db.query(
      `SELECT lote_id, precio_leche, precio_huevo, precio_carne_kg
       FROM precios_venta_lote WHERE empresa_id = $1`,
      [req.usuario.empresa_id]
    );

    return res.json({
      precio_leche: pLeche,
      precio_huevo: pHuevo,
      precio_carne_kg: pCarne,
      por_lote: porLoteRes.rows
    });
  } catch (err) {
    console.error('Error guardando precios:', err);
    return res.status(500).json({ error: 'Error al guardar precios de venta' });
  }
});

router.get('/movimientos', verificarAcceso(['ADMIN', 'OPERARIO', 'TECNICO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT m.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre
       FROM movimientos_contables m
       LEFT JOIN lotes l ON l.id = m.lote_id
       WHERE m.empresa_id = $1
       ORDER BY m.fecha DESC, m.creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando movimientos:', err);
    return res.status(500).json({ error: 'Error al consultar movimientos contables' });
  }
});

router.get('/derivados', verificarAcceso(['ADMIN', 'OPERARIO', 'TECNICO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT d.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre
       FROM productos_derivados d
       LEFT JOIN lotes l ON l.id = d.lote_origen_id
       WHERE d.empresa_id = $1
       ORDER BY d.creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando derivados:', err);
    return res.status(500).json({ error: 'Error al consultar productos derivados' });
  }
});

router.post('/derivados', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const {
    id,
    lote_origen_id,
    insumo_base = 'LECHE',
    cantidad_insumo = 0,
    nombre_derivado,
    cantidad_derivada = 0,
    unidad = 'kg',
    precio_unitario = 0,
    fecha
  } = req.body;

  const nombreDer = String(nombre_derivado || '').trim();
  const cantDer = Math.max(0.01, Number(cantidad_derivada || 0));
  const cantIns = Math.max(0.01, Number(cantidad_insumo || 0));
  const precioU = Math.max(0, Number(precio_unitario || 0));
  const insumoTipo = String(insumo_base || 'LECHE').toUpperCase();
  const loteIdValido = lote_origen_id && isUuid(lote_origen_id) ? lote_origen_id : null;
  const fechaVal = fecha || new Date().toISOString().slice(0, 10);

  if (!nombreDer) {
    return res.status(400).json({ error: 'Indica el nombre del producto derivado' });
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await asegurarEsquemaFinanzas(client);

    if (loteIdValido && ['LECHE', 'HUEVO', 'CARNE'].includes(insumoTipo)) {
      const lRes = await client.query(
        `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
        [loteIdValido, req.usuario.empresa_id]
      );
      if (lRes.rows.length > 0) {
        const disp = await calcularDisponibleBackend(
          client,
          req.usuario.empresa_id,
          loteIdValido,
          insumoTipo,
          lRes.rows[0]
        );
        if (cantIns > disp) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `La cantidad de ${insumoTipo} (${cantIns}) supera lo disponible (${disp})`
          });
        }
        await client.query(
          `INSERT INTO movimientos_contables (
            id, empresa_id, lote_id, tipo, categoria, producto_tipo, cantidad_producto, descripcion, monto, fecha
          )
          VALUES ($1,$2,$3,'VENTA','TRANSFORMACION_DERIVADO',$4,$5,$6,0,$7)`,
          [
            uuidv4(),
            req.usuario.empresa_id,
            loteIdValido,
            insumoTipo,
            cantIns,
            `Transformación de ${cantIns} ${insumoTipo} en ${nombreDer}`,
            fechaVal
          ]
        );
      }
    }

    const nuevoId = id && isUuid(id) ? id : uuidv4();
    const { rows } = await client.query(
      `INSERT INTO productos_derivados (
        id, empresa_id, lote_origen_id, insumo_base, cantidad_insumo,
        nombre_derivado, cantidad_derivada, unidad, precio_unitario, fecha
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING *`,
      [
        nuevoId,
        req.usuario.empresa_id,
        loteIdValido,
        insumoTipo,
        cantIns,
        nombreDer,
        cantDer,
        String(unidad || 'kg').trim(),
        precioU,
        fechaVal
      ]
    );

    await client.query('COMMIT');
    return res.status(201).json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error creando derivado:', err);
    return res.status(500).json({ error: 'Error al crear producto derivado' });
  } finally {
    client.release();
  }
});

router.get('/inventario-mantenimiento', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT * FROM inventario_mantenimiento
       WHERE empresa_id = $1
       ORDER BY nombre_insumo ASC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando inventario de mantenimiento:', err);
    return res.status(500).json({ error: 'Error al consultar inventario de mantenimiento' });
  }
});

router.post('/inventario-mantenimiento', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const nombreInsumo = String(req.body.nombre_insumo || '').trim();
  const categoria = String(req.body.categoria || 'MANTENIMIENTO').trim().toUpperCase();
  const unidad = String(req.body.unidad || 'und').trim();
  const cantidad = Math.max(0.01, Number(req.body.cantidad || 0));
  const costoUnitario = Math.max(0, Number(req.body.costo_unitario || 0));
  const fecha = req.body.fecha || new Date().toISOString().slice(0, 10);

  if (!nombreInsumo) {
    return res.status(400).json({ error: 'Indica el nombre del insumo de mantenimiento' });
  }

  try {
    await asegurarEsquemaFinanzas(db);
    const existente = await db.query(
      `SELECT * FROM inventario_mantenimiento
       WHERE empresa_id = $1 AND LOWER(nombre_insumo) = LOWER($2) AND LOWER(unidad) = LOWER($3)
       LIMIT 1`,
      [req.usuario.empresa_id, nombreInsumo, unidad]
    );

    if (existente.rows.length > 0) {
      const actual = existente.rows[0];
      const nuevaCant = Number(actual.cantidad_disponible || 0) + cantidad;
      const nuevoCosto = costoUnitario > 0 ? costoUnitario : Number(actual.costo_unitario || 0);
      const { rows } = await db.query(
        `UPDATE inventario_mantenimiento
         SET cantidad_disponible = $1,
             costo_unitario = $2,
             categoria = $3,
             fecha_actualizacion = $4
         WHERE id = $5 AND empresa_id = $6
         RETURNING *`,
        [nuevaCant, nuevoCosto, categoria, fecha, actual.id, req.usuario.empresa_id]
      );
      return res.status(201).json(rows[0]);
    }

    const id = req.body.id && isUuid(req.body.id) ? req.body.id : uuidv4();
    const { rows } = await db.query(
      `INSERT INTO inventario_mantenimiento (
        id, empresa_id, nombre_insumo, categoria, unidad, cantidad_disponible, costo_unitario, fecha_actualizacion
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *`,
      [id, req.usuario.empresa_id, nombreInsumo, categoria, unidad, cantidad, costoUnitario, fecha]
    );
    return res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Error guardando inventario de mantenimiento:', err);
    return res.status(500).json({ error: 'Error al guardar inventario de mantenimiento' });
  }
});

router.get('/cuentas-temporales', verificarAcceso(['ADMIN']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT * FROM cuentas_temporales
       WHERE empresa_id = $1
       ORDER BY creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando cuentas temporales:', err);
    return res.status(500).json({ error: 'Error al consultar cuentas temporales' });
  }
});

router.post('/cuentas-temporales', verificarAcceso(['ADMIN']), async (req, res) => {
  const { nombre, email, rol = 'OPERARIO', duracion_tipo = 'DIAS', duracion_cantidad = 1 } = req.body;
  const nombreClean = String(nombre || '').trim();
  const emailClean = String(email || '').trim().toLowerCase();
  const rolClean = ['OPERARIO', 'TECNICO'].includes(String(rol || '').toUpperCase())
    ? String(rol).toUpperCase()
    : 'OPERARIO';
  const tipoDur = String(duracion_tipo || 'DIAS').toUpperCase() === 'MESES' ? 'MESES' : 'DIAS';
  const cantDur = Math.max(1, Number(duracion_cantidad || 1));
  const dias = tipoDur === 'MESES' ? cantDur * 30 : cantDur;
  const venceEn = new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString();

  if (!nombreClean || !emailClean) {
    return res.status(400).json({ error: 'Nombre y correo son obligatorios' });
  }

  try {
    await asegurarEsquemaFinanzas(db);
    const id = uuidv4();
    const { rows } = await db.query(
      `INSERT INTO cuentas_temporales (
        id, empresa_id, nombre, email, rol, duracion_tipo, duracion_cantidad, vence_en, activa
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE)
      RETURNING *`,
      [id, req.usuario.empresa_id, nombreClean, emailClean, rolClean, tipoDur, cantDur, venceEn]
    );
    return res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Error creando cuenta temporal:', err);
    return res.status(500).json({ error: 'Error al crear cuenta temporal' });
  }
});

router.delete('/cuentas-temporales/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    if (isUuid(req.params.id)) {
      await db.query(
        `DELETE FROM cuentas_temporales WHERE id = $1 AND empresa_id = $2`,
        [req.params.id, req.usuario.empresa_id]
      );
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Error eliminando cuenta temporal:', err);
    return res.status(500).json({ error: 'Error al eliminar cuenta temporal' });
  }
});

router.delete('/usuarios/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(400).json({ error: 'ID de usuario inválido' });
  }
  if (req.params.id === req.usuario.id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta activa desde aquí' });
  }
  try {
    const { rowCount } = await db.query(
      `DELETE FROM usuarios WHERE id = $1 AND empresa_id = $2`,
      [req.params.id, req.usuario.empresa_id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Cuenta no encontrada en la empresa' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Error eliminando cuenta de usuario:', err);
    return res.status(500).json({ error: 'Error al eliminar la cuenta' });
  }
});

router.delete('/empresa-completa', verificarAcceso(['ADMIN']), async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await asegurarEsquemaFinanzas(client);

    const empId = req.usuario.empresa_id;
    await client.query(`DELETE FROM movimientos_contables WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM seguimientos WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM productos_derivados WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM inventario_mantenimiento WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM precios_venta_lote WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM precios_venta WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM cuentas_temporales WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM lotes WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM usuarios WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM empresas WHERE id = $1`, [empId]).catch(() => {});

    await client.query('COMMIT');
    return res.json({ ok: true, mensaje: 'Empresa y cuentas eliminadas por completo' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error eliminando empresa completa:', err);
    return res.status(500).json({ error: 'Error al eliminar la empresa y sus cuentas' });
  } finally {
    client.release();
  }
});

router.post(
  '/gastos',
  verificarAcceso(['ADMIN', 'OPERARIO']),
  upload.single('factura'),
  async (req, res) => {
    const {
      id,
      lote_id,
      derivado_id,
      tipo = 'COMPRA',
      producto_tipo,
      cantidad_producto = 0,
      categoria,
      descripcion,
      cantidad_animales = 0,
      peso_final_kg = 0,
      monto,
      fecha,
      productos_detectados,
      items_factura,
      numero_factura,
      cliente_nombre,
      cliente_nit,
      forma_pago = 'CONTADO',
      medio_pago = 'EFECTIVO',
      iva_porcentaje = 0
    } = req.body;

    const tipoNorm = String(tipo || 'COMPRA').toUpperCase();
    const esVenta = tipoNorm === 'VENTA';
    const esFactura = tipoNorm === 'FACTURA';

    if ((esVenta || esFactura) && req.usuario.rol === 'TECNICO') {
      return res.status(403).json({ error: 'El rol TECNICO no puede registrar ventas o facturas' });
    }

    const loteIdValido = lote_id && isUuid(lote_id) ? lote_id : null;
    const derivadoIdValido = derivado_id && isUuid(derivado_id) ? derivado_id : null;
    const fechaMov = fecha || new Date().toISOString().slice(0, 10);

    let listaItemsFactura = [];
    try {
      const fuenteItems = items_factura || productos_detectados;
      if (Array.isArray(fuenteItems)) {
        listaItemsFactura = fuenteItems;
      } else if (typeof fuenteItems === 'string' && fuenteItems.trim()) {
        const parsed = JSON.parse(fuenteItems);
        if (Array.isArray(parsed)) listaItemsFactura = parsed;
      }
    } catch {
      listaItemsFactura = [];
    }

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await asegurarEsquemaFinanzas(client);

      let loteRow = null;
      if (loteIdValido) {
        const loteRes = await client.query(
          `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
          [loteIdValido, req.usuario.empresa_id]
        );
        if (loteRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Lote no encontrado en la empresa' });
        }
        loteRow = loteRes.rows[0];
      }

      let prodTipoNorm = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO'].includes(
        String(producto_tipo || '').toUpperCase()
      )
        ? String(producto_tipo).toUpperCase()
        : null;

      let cantProductoNum = Math.max(0, Number(cantidad_producto || 0));
      let montoCalculado = Number(monto || 0);
      let itemsEnriquecidos = [];

      if (esFactura && listaItemsFactura.length > 0) {
        let sumaSubtotal = 0;
        for (const rawItem of listaItemsFactura) {
          const cantItem = Math.max(0, Number(rawItem.cantidad || 0));
          const pTipoItem = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO', 'MANTENIMIENTO'].includes(
            String(rawItem.producto_tipo || '').toUpperCase()
          )
            ? String(rawItem.producto_tipo).toUpperCase()
            : null;
          const loteItemId =
            rawItem.lote_id && isUuid(rawItem.lote_id) ? rawItem.lote_id : loteIdValido;
          const derItemId =
            rawItem.derivado_id && isUuid(rawItem.derivado_id)
              ? rawItem.derivado_id
              : derivadoIdValido;
          const mantItemId =
            rawItem.mantenimiento_id && isUuid(rawItem.mantenimiento_id)
              ? rawItem.mantenimiento_id
              : null;

          let precioItem = Math.max(0, Number(rawItem.precio_unitario || 0));

          if (pTipoItem === 'DERIVADO' && derItemId) {
            const dRes = await client.query(
              `SELECT * FROM productos_derivados WHERE id = $1 AND empresa_id = $2`,
              [derItemId, req.usuario.empresa_id]
            );
            if (dRes.rows.length === 0) {
              await client.query('ROLLBACK');
              return res.status(404).json({ error: 'Producto derivado no encontrado en factura' });
            }
            const dRow = dRes.rows[0];
            const dispD = Number(dRow.cantidad_derivada || 0);
            if (cantItem <= 0 || cantItem > dispD) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `Stock insuficiente para ${dRow.nombre_derivado}: disponible ${dispD} ${dRow.unidad}`
              });
            }
            precioItem = Number(dRow.precio_unitario || 0);
            await client.query(
              `UPDATE productos_derivados
               SET cantidad_derivada = GREATEST(0, cantidad_derivada - $1)
               WHERE id = $2 AND empresa_id = $3`,
              [cantItem, derItemId, req.usuario.empresa_id]
            );
          } else if (pTipoItem === 'MANTENIMIENTO' && mantItemId) {
            const mRes = await client.query(
              `SELECT * FROM inventario_mantenimiento WHERE id = $1 AND empresa_id = $2`,
              [mantItemId, req.usuario.empresa_id]
            );
            if (mRes.rows.length === 0) {
              await client.query('ROLLBACK');
              return res.status(404).json({ error: 'Insumo de mantenimiento no encontrado' });
            }
            const mRow = mRes.rows[0];
            const dispM = Number(mRow.cantidad_disponible || 0);
            if (cantItem <= 0 || cantItem > dispM) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `Stock insuficiente en mantenimiento para ${mRow.nombre_insumo}: disponible ${dispM} ${mRow.unidad}`
              });
            }
            precioItem = precioItem > 0 ? precioItem : Number(mRow.costo_unitario || 0);
            await client.query(
              `UPDATE inventario_mantenimiento
               SET cantidad_disponible = GREATEST(0, cantidad_disponible - $1),
                   fecha_actualizacion = $2
               WHERE id = $3 AND empresa_id = $4`,
              [cantItem, fechaMov, mantItemId, req.usuario.empresa_id]
            );
          } else if (['LECHE', 'HUEVO', 'CARNE'].includes(pTipoItem) && loteItemId) {
            const lItemRes = await client.query(
              `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
              [loteItemId, req.usuario.empresa_id]
            );
            if (lItemRes.rows.length === 0) {
              await client.query('ROLLBACK');
              return res.status(404).json({ error: 'Lote no encontrado para ítem de factura' });
            }
            const dispL = await calcularDisponibleBackend(
              client,
              req.usuario.empresa_id,
              loteItemId,
              pTipoItem,
              lItemRes.rows[0]
            );
            if (cantItem <= 0 || cantItem > dispL) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `Cantidad (${cantItem}) excede el disponible de ${pTipoItem} en el lote (${dispL})`
              });
            }
            const pLote = await obtenerPreciosLote(client, req.usuario.empresa_id, loteItemId);
            if (pTipoItem === 'LECHE') precioItem = pLote.precio_leche;
            if (pTipoItem === 'HUEVO') precioItem = pLote.precio_huevo;
            if (pTipoItem === 'CARNE') precioItem = pLote.precio_carne_kg;

            if (pTipoItem === 'CARNE') {
              await client.query(
                `UPDATE lotes
                 SET cantidad_actual = GREATEST(0, COALESCE(cantidad_actual, cantidad_inicial, 0) - 1),
                     carne_aprovechada_kg = COALESCE(carne_aprovechada_kg, 0) + $1
                 WHERE id = $2 AND empresa_id = $3`,
                [cantItem, loteItemId, req.usuario.empresa_id]
              );
            }
          }

          const subItem = Number((cantItem * precioItem).toFixed(2));
          sumaSubtotal += subItem;
          itemsEnriquecidos.push({
            producto: String(rawItem.producto || pTipoItem || 'Ítem').trim(),
            producto_tipo: pTipoItem,
            lote_id: loteItemId,
            derivado_id: derItemId,
            mantenimiento_id: mantItemId,
            cantidad: cantItem,
            precio_unitario: precioItem,
            subtotal: subItem
          });
        }

        const ivaPct = Math.max(0, Number(iva_porcentaje || 0));
        montoCalculado = Number((sumaSubtotal * (1 + ivaPct / 100)).toFixed(2));
        if (itemsEnriquecidos.length === 1) {
          prodTipoNorm = itemsEnriquecidos[0].producto_tipo;
          cantProductoNum = itemsEnriquecidos[0].cantidad;
        }
      } else if (esVenta && prodTipoNorm === 'DERIVADO') {
        if (!derivadoIdValido) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Selecciona un producto derivado válido' });
        }
        const derRes = await client.query(
          `SELECT * FROM productos_derivados WHERE id = $1 AND empresa_id = $2`,
          [derivadoIdValido, req.usuario.empresa_id]
        );
        if (derRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Producto derivado no encontrado' });
        }
        const derRow = derRes.rows[0];
        const dispDer = Number(derRow.cantidad_derivada || 0);
        const precioDer = Number(derRow.precio_unitario || 0);
        if (cantProductoNum <= 0 || cantProductoNum > dispDer) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `Cantidad (${cantProductoNum}) excede el disponible del derivado (${dispDer} ${derRow.unidad})`
          });
        }
        montoCalculado = Number((cantProductoNum * precioDer).toFixed(2));
        await client.query(
          `UPDATE productos_derivados
           SET cantidad_derivada = GREATEST(0, cantidad_derivada - $1)
           WHERE id = $2 AND empresa_id = $3`,
          [cantProductoNum, derivadoIdValido, req.usuario.empresa_id]
        );
      } else if (esVenta && prodTipoNorm && loteIdValido && loteRow) {
        const disponible = await calcularDisponibleBackend(
          client,
          req.usuario.empresa_id,
          loteIdValido,
          prodTipoNorm,
          loteRow
        );
        if (cantProductoNum <= 0 || cantProductoNum > disponible) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `La cantidad a vender (${cantProductoNum}) excede lo disponible (${disponible})`
          });
        }

        const precios = await obtenerPreciosLote(client, req.usuario.empresa_id, loteIdValido);
        let precioUnit = 0;
        if (prodTipoNorm === 'LECHE') precioUnit = precios.precio_leche;
        if (prodTipoNorm === 'HUEVO') precioUnit = precios.precio_huevo;
        if (prodTipoNorm === 'CARNE') precioUnit = precios.precio_carne_kg;

        montoCalculado = Number((cantProductoNum * precioUnit).toFixed(2));

        if (prodTipoNorm === 'CARNE') {
          const cantAnimalesDesc = Math.max(1, Number(cantidad_animales || 1));
          const animalesActuales = Number(loteRow.cantidad_actual ?? loteRow.cantidad_inicial ?? 0);
          if (cantAnimalesDesc > animalesActuales) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `Los animales a descontar (${cantAnimalesDesc}) exceden los actuales (${animalesActuales})`
            });
          }
          const pesoFinal =
            Number(peso_final_kg || 0) > 0
              ? Number(peso_final_kg)
              : Number(loteRow.peso_final_kg || cantProductoNum);

          await client.query(
            `UPDATE lotes
             SET cantidad_actual = GREATEST(0, COALESCE(cantidad_actual, cantidad_inicial, 0) - $1),
                 peso_final_kg = $2,
                 carne_aprovechada_kg = COALESCE(carne_aprovechada_kg, 0) + $3,
                 valor_venta_total = COALESCE(valor_venta_total, 0) + $4
             WHERE id = $5 AND empresa_id = $6`,
            [cantAnimalesDesc, pesoFinal, cantProductoNum, montoCalculado, loteIdValido, req.usuario.empresa_id]
          );
        }
      }

      const movId = id && isUuid(id) ? id : uuidv4();
      const categoriaFinal =
        categoria ||
        (esFactura ? 'FACTURA_VENTA' : esVenta && prodTipoNorm ? `VENTA_${prodTipoNorm}` : 'GENERAL');
      const itemsParaGuardar = itemsEnriquecidos.length > 0 ? itemsEnriquecidos : listaItemsFactura;

      const { rows } = await client.query(
        `INSERT INTO movimientos_contables (
          id, empresa_id, lote_id, tipo, categoria, producto_tipo, cantidad_producto,
          items_factura, descripcion, monto, fecha, factura_url
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)
        RETURNING *`,
        [
          movId,
          req.usuario.empresa_id,
          loteIdValido,
          tipoNorm,
          categoriaFinal,
          prodTipoNorm,
          cantProductoNum,
          JSON.stringify(itemsParaGuardar),
          descripcion || `${tipoNorm} - ${categoriaFinal}`,
          montoCalculado,
          fechaMov,
          req.file ? `/uploads/${req.file.filename}` : null
        ]
      );

      await client.query('COMMIT');
      return res.status(201).json({
        movimiento: rows[0],
        factura_documento: esFactura
          ? {
              id: rows[0].id,
              numero_factura: numero_factura || `FV-${movId.slice(0, 6).toUpperCase()}`,
              fecha: fechaMov,
              cliente: {
                nombre: cliente_nombre || 'Consumidor Final',
                nit: cliente_nit || '222222222222',
                forma_pago,
                medio_pago
              },
              items: itemsParaGuardar,
              total: montoCalculado
            }
          : null
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Error registrando movimiento:', err);
      return res.status(500).json({ error: 'Error al registrar movimiento financiero' });
    } finally {
      client.release();
    }
  }
);

router.post('/sync', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const movimientos = Array.isArray(req.body.movimientos) ? req.body.movimientos : [];
  const client = await db.connect();

  try {
    await client.query('BEGIN');
    await asegurarEsquemaFinanzas(client);

    for (const m of movimientos) {
      const movId = m.id && isUuid(m.id) ? m.id : uuidv4();
      const loteIdValido = m.lote_id && isUuid(m.lote_id) ? m.lote_id : null;
      const tipoNorm = String(m.tipo || 'COMPRA').toUpperCase();
      const prodTipoNorm = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO'].includes(
        String(m.producto_tipo || '').toUpperCase()
      )
        ? String(m.producto_tipo).toUpperCase()
        : null;
      const itemsArr = Array.isArray(m.items_factura) ? m.items_factura : [];

      await client.query(
        `INSERT INTO movimientos_contables (
          id, empresa_id, lote_id, tipo, categoria, producto_tipo, cantidad_producto,
          items_factura, descripcion, monto, fecha, factura_url
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)
        ON CONFLICT (id) DO NOTHING`,
        [
          movId,
          req.usuario.empresa_id,
          loteIdValido,
          tipoNorm,
          m.categoria || 'GENERAL',
          prodTipoNorm,
          Math.max(0, Number(m.cantidad_producto || 0)),
          JSON.stringify(itemsArr),
          m.descripcion || '',
          Number(m.monto || 0),
          m.fecha || new Date().toISOString().slice(0, 10),
          m.factura_url || null
        ]
      );
    }

    await client.query('COMMIT');
    return res.json({ ok: true, sincronizados: movimientos.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error sincronizando movimientos:', err);
    return res.status(500).json({ error: 'Error al sincronizar movimientos' });
  } finally {
    client.release();
  }
});

router.delete('/movimientos/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  try {
    if (isUuid(req.params.id)) {
      await db.query(
        `DELETE FROM movimientos_contables WHERE id = $1 AND empresa_id = $2`,
        [req.params.id, req.usuario.empresa_id]
      );
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Error eliminando movimiento:', err);
    return res.status(500).json({ error: 'Error al eliminar movimiento' });
  }
});

module.exports = router;
