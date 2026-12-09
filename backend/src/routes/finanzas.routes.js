const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4, validate: isUuid } = require('uuid');
const db = require('../config/db');
const { verificarAcceso } = require('../middlewares/auth');

const router = express.Router();
const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) =>
    cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`)
});
const upload = multer({ storage });

let esquemaVerificado = false;

async function asegurarEsquemaFinanzas(clientOrPool) {
  if (esquemaVerificado) return;

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS precios_productos (
      empresa_id UUID PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
      precio_leche NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_huevo NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_carne_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS precios_lotes (
      lote_id UUID PRIMARY KEY REFERENCES lotes(id) ON DELETE CASCADE,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      precio_leche NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_huevo NUMERIC(14,2) NOT NULL DEFAULT 0,
      precio_carne_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS productos_derivados (
      id UUID PRIMARY KEY,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      lote_origen_id UUID REFERENCES lotes(id) ON DELETE SET NULL,
      insumo_base VARCHAR(40) NOT NULL,
      cantidad_insumo NUMERIC(14,2) NOT NULL DEFAULT 0,
      nombre_derivado VARCHAR(120) NOT NULL,
      cantidad_derivada NUMERIC(14,2) NOT NULL DEFAULT 0,
      unidad VARCHAR(30) NOT NULL DEFAULT 'und',
      precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
      ubicacion VARCHAR(140) NOT NULL DEFAULT 'Bodega Derivados',
      fecha VARCHAR(20) NOT NULL,
      creado_por UUID,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    ALTER TABLE productos_derivados
      ADD COLUMN IF NOT EXISTS ubicacion VARCHAR(140) NOT NULL DEFAULT 'Bodega Derivados';
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS inventario_insumos (
      id UUID PRIMARY KEY,
      empresa_id UUID NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      lote_id UUID REFERENCES lotes(id) ON DELETE SET NULL,
      nombre VARCHAR(140) NOT NULL,
      categoria VARCHAR(60) NOT NULL DEFAULT 'MANTENIMIENTO',
      cantidad NUMERIC(14,2) NOT NULL DEFAULT 0,
      unidad VARCHAR(30) NOT NULL DEFAULT 'und',
      ubicacion VARCHAR(140) NOT NULL DEFAULT 'Bodega General',
      costo_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
      duracion_cantidad INT NOT NULL DEFAULT 7,
      vence_en TIMESTAMPTZ NOT NULL,
      activa BOOLEAN NOT NULL DEFAULT TRUE,
      creado_por UUID,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    CREATE TABLE IF NOT EXISTS configuracion_empresa (
      empresa_id UUID PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
      razon_social VARCHAR(180) NOT NULL DEFAULT '',
      nit VARCHAR(60) NOT NULL DEFAULT '',
      direccion VARCHAR(200) NOT NULL DEFAULT '',
      telefono VARCHAR(60) NOT NULL DEFAULT '',
      resolucion_dian VARCHAR(180) NOT NULL DEFAULT '',
      regimen_iva VARCHAR(120) NOT NULL DEFAULT '',
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await clientOrPool.query(`
    ALTER TABLE lotes
      ADD COLUMN IF NOT EXISTS carne_aprovechada_kg NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS origen_tipo VARCHAR(30) DEFAULT 'COMPRA',
      ADD COLUMN IF NOT EXISTS ubicacion VARCHAR(140) NOT NULL DEFAULT 'Área de Producción',
      ADD COLUMN IF NOT EXISTS producciones_habilitadas JSONB DEFAULT '["CARNE","LECHE","HUEVO"]'::jsonb;
  `);

  await clientOrPool.query(`
    ALTER TABLE movimientos_contables
      ADD COLUMN IF NOT EXISTS producto_tipo VARCHAR(30),
      ADD COLUMN IF NOT EXISTS derivado_id UUID,
      ADD COLUMN IF NOT EXISTS cantidad_producto NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS precio_unitario NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS ubicacion VARCHAR(140) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS productos_detectados JSONB DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS items_factura JSONB DEFAULT '[]'::jsonb;
  `);

  esquemaVerificado = true;
}

function analizarTextoFactura(textoEntrada = '', nombreArchivo = '') {
  const combinado = `${nombreArchivo} ${textoEntrada}`.trim();
  const lower = combinado.toLowerCase();

  let tipoGasto = 'INSUMOS';
  if (lower.includes('concentrado') || lower.includes('alimento') || lower.includes('maiz') || lower.includes('silo')) {
    tipoGasto = 'ALIMENTO';
  } else if (lower.includes('vacuna') || lower.includes('medic') || lower.includes('veterin') || lower.includes('sanidad')) {
    tipoGasto = 'SANIDAD';
  } else if (lower.includes('lote') || lower.includes('ganado') || lower.includes('gallina') || lower.includes('cerdo')) {
    tipoGasto = 'COMPRA_LOTE';
  } else if (lower.includes('leche') || lower.includes('huevo') || lower.includes('carne') || lower.includes('queso')) {
    tipoGasto = 'COMPRA_PRODUCTO';
  }

  const candidatosMonto = [];
  const regexTotal = /(?:total|valor\s*a\s*pagar|neto|importe|monto)[^\d$]*\$?\s*([\d.,]+)/gi;
  let matchTotal;
  while ((matchTotal = regexTotal.exec(combinado)) !== null) {
    const limpio = Number(String(matchTotal[1]).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (Number.isFinite(limpio) && limpio > 0) candidatosMonto.push(limpio);
  }

  if (candidatosMonto.length === 0) {
    const regexNumeros = /\$?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/g;
    let matchNum;
    while ((matchNum = regexNumeros.exec(combinado)) !== null) {
      const limpio = Number(String(matchNum[1]).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
      if (Number.isFinite(limpio) && limpio >= 100) candidatosMonto.push(limpio);
    }
  }

  const montoDetectado = candidatosMonto.length > 0 ? Math.max(...candidatosMonto) : 0;

  const catalogoProductos = [
    { clave: 'leche', nombre: 'Leche', unidad: 'L' },
    { clave: 'huevo', nombre: 'Huevos', unidad: 'und' },
    { clave: 'carne', nombre: 'Carne', unidad: 'kg' },
    { clave: 'concentrado', nombre: 'Concentrado / Alimento', unidad: 'kg' },
    { clave: 'vacuna', nombre: 'Vacuna / Medicamento', unidad: 'und' },
    { clave: 'queso', nombre: 'Queso', unidad: 'kg' },
    { clave: 'yogur', nombre: 'Yogur', unidad: 'L' }
  ];

  const productosDetectados = [];
  for (const item of catalogoProductos) {
    if (lower.includes(item.clave)) {
      const cantMatch = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:${item.clave}|${item.unidad})`, 'i').exec(combinado);
      const cantidad = cantMatch ? Number(String(cantMatch[1]).replace(',', '.')) || 1 : 1;
      productosDetectados.push({
        producto: item.nombre,
        cantidad,
        unidad: item.unidad,
        precio_unitario: 0
      });
    }
  }

  return {
    monto_detectado: montoDetectado,
    tipo_gasto: tipoGasto,
    productos_detectados: productosDetectados
  };
}

async function obtenerPreciosGenerales(clientOrPool, empresaId) {
  await asegurarEsquemaFinanzas(clientOrPool);
  const { rows } = await clientOrPool.query(
    `SELECT empresa_id, precio_leche, precio_huevo, precio_carne_kg
     FROM precios_productos
     WHERE empresa_id = $1`,
    [empresaId]
  );
  if (rows.length > 0) {
    return {
      empresa_id: empresaId,
      precio_leche: Number(rows[0].precio_leche || 0),
      precio_huevo: Number(rows[0].precio_huevo || 0),
      precio_carne_kg: Number(rows[0].precio_carne_kg || 0)
    };
  }
  return {
    empresa_id: empresaId,
    precio_leche: 0,
    precio_huevo: 0,
    precio_carne_kg: 0
  };
}

async function obtenerPreciosLote(clientOrPool, empresaId, loteId) {
  await asegurarEsquemaFinanzas(clientOrPool);
  const base = await obtenerPreciosGenerales(clientOrPool, empresaId);
  if (!loteId) {
    return { lote_id: null, ...base };
  }

  const { rows } = await clientOrPool.query(
    `SELECT lote_id, precio_leche, precio_huevo, precio_carne_kg
     FROM precios_lotes
     WHERE lote_id = $1 AND empresa_id = $2`,
    [loteId, empresaId]
  );

  if (rows.length > 0) {
    return {
      lote_id: loteId,
      empresa_id: empresaId,
      precio_leche: Number(rows[0].precio_leche ?? base.precio_leche),
      precio_huevo: Number(rows[0].precio_huevo ?? base.precio_huevo),
      precio_carne_kg: Number(rows[0].precio_carne_kg ?? base.precio_carne_kg)
    };
  }

  return { lote_id: loteId, ...base };
}

async function listarPreciosPorLote(clientOrPool, empresaId) {
  await asegurarEsquemaFinanzas(clientOrPool);
  const base = await obtenerPreciosGenerales(clientOrPool, empresaId);
  const { rows } = await clientOrPool.query(
    `SELECT l.id AS lote_id,
            l.codigo,
            l.nombre,
            l.especie,
            COALESCE(pl.precio_leche, $2) AS precio_leche,
            COALESCE(pl.precio_huevo, $3) AS precio_huevo,
            COALESCE(pl.precio_carne_kg, $4) AS precio_carne_kg
     FROM lotes l
     LEFT JOIN precios_lotes pl ON pl.lote_id = l.id AND pl.empresa_id = l.empresa_id
     WHERE l.empresa_id = $1
     ORDER BY l.codigo ASC, l.nombre ASC`,
    [empresaId, base.precio_leche, base.precio_huevo, base.precio_carne_kg]
  );
  return rows.map((r) => ({
    lote_id: r.lote_id,
    codigo: r.codigo,
    nombre: r.nombre,
    especie: r.especie,
    precio_leche: Number(r.precio_leche || 0),
    precio_huevo: Number(r.precio_huevo || 0),
    precio_carne_kg: Number(r.precio_carne_kg || 0)
  }));
}

async function calcularDisponibleBackend(client, empresaId, loteId, prodTipo, loteRow) {
  const ventasRes = await client.query(
    `SELECT COALESCE(SUM(cantidad_producto), 0) AS vendido
     FROM movimientos_contables
     WHERE empresa_id = $1 AND lote_id = $2 AND UPPER(tipo) IN ('VENTA', 'FACTURA') AND UPPER(producto_tipo) = $3`,
    [empresaId, loteId, prodTipo]
  );
  const vendido = Number(ventasRes.rows[0]?.vendido || 0);

  if (prodTipo === 'LECHE') {
    const prodRes = await client.query(
      `SELECT COALESCE(SUM(valor_principal), 0) AS producido
       FROM seguimientos
       WHERE empresa_id = $1 AND lote_id = $2 AND UPPER(tipo_registro) IN ('LECHE_LITROS', 'LECHE')`,
      [empresaId, loteId]
    );
    const producido = Number(prodRes.rows[0]?.producido || 0);
    return Math.max(0, producido - vendido);
  }

  if (prodTipo === 'HUEVO') {
    const prodRes = await client.query(
      `SELECT COALESCE(SUM(valor_principal), 0) AS producido
       FROM seguimientos
       WHERE empresa_id = $1 AND lote_id = $2 AND UPPER(tipo_registro) IN ('HUEVOS', 'HUEVO')`,
      [empresaId, loteId]
    );
    const producido = Number(prodRes.rows[0]?.producido || 0);
    return Math.max(0, producido - vendido);
  }

  const pesoRes = await client.query(
    `SELECT COALESCE(SUM(valor_principal), 0) AS peso_diario
     FROM seguimientos
     WHERE empresa_id = $1 AND lote_id = $2 AND UPPER(tipo_registro) IN ('PESO_KG', 'CARNE_KG', 'CARNE')`,
    [empresaId, loteId]
  );
  const basePeso = Math.max(
    Number(pesoRes.rows[0]?.peso_diario || 0),
    Number(loteRow?.peso_final_kg || 0)
  );
  return Math.max(0, basePeso - vendido);
}

async function descontarEnSeguimientos(client, empresaId, loteId, tiposRegistro, cantidadADescontar, fechaMov, autorNombre, descMotivo) {
  let restante = Number(cantidadADescontar || 0);
  if (restante <= 0) return;

  const { rows } = await client.query(
    `SELECT id, valor_principal
     FROM seguimientos
     WHERE empresa_id = $1
       AND lote_id = $2
       AND UPPER(tipo_registro) = ANY($3::text[])
       AND COALESCE(valor_principal, 0) > 0
     ORDER BY fecha_registro ASC, creado_en ASC`,
    [empresaId, loteId, tiposRegistro]
  );

  for (const r of rows) {
    if (restante <= 0) break;
    const actual = Number(r.valor_principal || 0);
    const descontarAqui = Math.min(actual, restante);
    const nuevoVal = Number((actual - descontarAqui).toFixed(2));
    restante = Number((restante - descontarAqui).toFixed(2));

    await client.query(
      `UPDATE seguimientos SET valor_principal = $1 WHERE id = $2 AND empresa_id = $3`,
      [nuevoVal, r.id, empresaId]
    );
  }

  await client.query(
    `INSERT INTO seguimientos (
      id, empresa_id, lote_id, usuario_id, autor_nombre, tipo_registro,
      valor_principal, alimento_kg, mortalidad, ingresos_animales, observaciones, fecha_registro
    )
    VALUES ($1,$2,$3,NULL,$4,$5,$6,0,0,0,$7,$8)`,
    [
      uuidv4(),
      empresaId,
      loteId,
      autorNombre || 'Facturación',
      `SALIDA_${tiposRegistro[0]}`,
      -Number(cantidadADescontar || 0),
      descMotivo || `Descuento por factura (${cantidadADescontar})`,
      fechaMov || new Date().toISOString().slice(0, 10)
    ]
  );
}

async function listarMovimientos(empresaId) {
  const { rows } = await db.query(
    `SELECT m.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre, l.especie AS lote_especie
     FROM movimientos_contables m
     LEFT JOIN lotes l ON l.id = m.lote_id
     WHERE m.empresa_id = $1
     ORDER BY m.fecha DESC, m.creado_en DESC`,
    [empresaId]
  );
  return rows;
}

async function eliminarMovimientoYRevertir(client, empresaId, movId) {
  const movRes = await client.query(
    `SELECT * FROM movimientos_contables WHERE id = $1 AND empresa_id = $2`,
    [movId, empresaId]
  );

  if (movRes.rows.length === 0) {
    return { eliminado: false, lote: null };
  }

  const mov = movRes.rows[0];
  let loteActualizado = null;

  if (mov.lote_id) {
    const loteRes = await client.query(
      `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
      [mov.lote_id, empresaId]
    );

    if (loteRes.rows.length > 0) {
      const lote = loteRes.rows[0];
      const tipo = String(mov.tipo || '').toUpperCase();
      const prodTipo = String(mov.producto_tipo || '').toUpperCase();
      const monto = Number(mov.monto || 0);
      const cantProd = Number(mov.cantidad_producto || 0);
      const cantAnim = Number(mov.cantidad_animales || 0);

      let nuevaCant = Number(lote.cantidad_actual ?? lote.cantidad_inicial ?? 0);
      let nuevaVenta = Number(lote.valor_venta_total || 0);
      let nuevaCompra = Number(lote.costo_compra_total || 0);
      let nuevaCarneAprovechada = Number(lote.carne_aprovechada_kg || 0);

      if (tipo === 'VENTA' || tipo === 'FACTURA') {
        nuevaVenta = Math.max(0, nuevaVenta - monto);
        if (prodTipo === 'CARNE') {
          const descAnim = cantAnim > 0 ? cantAnim : 1;
          nuevaCant = nuevaCant + descAnim;
          nuevaCarneAprovechada = Math.max(0, nuevaCarneAprovechada - cantProd);
        } else if (!prodTipo && cantAnim > 0) {
          nuevaCant = nuevaCant + cantAnim;
        }
      } else if (tipo === 'COMPRA') {
        nuevaCompra = Math.max(0, nuevaCompra - monto);
        if (cantAnim > 0) {
          nuevaCant = Math.max(0, nuevaCant - cantAnim);
        }
      }

      const updRes = await client.query(
        `UPDATE lotes
         SET cantidad_actual = $1,
             valor_venta_total = $2,
             costo_compra_total = $3,
             carne_aprovechada_kg = $4
         WHERE id = $5 AND empresa_id = $6
         RETURNING *`,
        [nuevaCant, nuevaVenta, nuevaCompra, nuevaCarneAprovechada, mov.lote_id, empresaId]
      );
      loteActualizado = updRes.rows[0];

      if (tipo === 'VENTA' || tipo === 'FACTURA') {
        await client.query(
          `DELETE FROM seguimientos
           WHERE empresa_id = $1
             AND lote_id = $2
             AND fecha_registro = $3
             AND tipo_registro LIKE 'VENTA_%'
             AND ABS(COALESCE(valor_principal, 0) - $4) < 0.01`,
          [empresaId, mov.lote_id, mov.fecha, cantProd > 0 ? cantProd : monto]
        );
      }
    }
  }

  if (
    ['VENTA', 'FACTURA'].includes(String(mov.tipo || '').toUpperCase()) &&
    String(mov.producto_tipo || '').toUpperCase() === 'DERIVADO' &&
    mov.derivado_id &&
    isUuid(mov.derivado_id)
  ) {
    await client.query(
      `UPDATE productos_derivados
       SET cantidad_derivada = cantidad_derivada + $1
       WHERE id = $2 AND empresa_id = $3`,
      [Number(mov.cantidad_producto || 0), mov.derivado_id, empresaId]
    );
  }

  await client.query(
    `DELETE FROM movimientos_contables WHERE id = $1 AND empresa_id = $2`,
    [movId, empresaId]
  );

  return { eliminado: true, lote: loteActualizado };
}

router.get('/config-empresa', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT * FROM configuracion_empresa WHERE empresa_id = $1`,
      [req.usuario.empresa_id]
    );
    return res.json(
      rows[0] || {
        empresa_id: req.usuario.empresa_id,
        razon_social: '',
        nit: '',
        direccion: '',
        telefono: '',
        resolucion_dian: '',
        regimen_iva: ''
      }
    );
  } catch (err) {
    console.error('Error consultando config empresa:', err);
    return res.status(500).json({ error: 'Error al consultar configuración de empresa' });
  }
});

router.put('/config-empresa', verificarAcceso(['ADMIN']), async (req, res) => {
  const {
    razon_social = '',
    nit = '',
    direccion = '',
    telefono = '',
    resolucion_dian = '',
    regimen_iva = ''
  } = req.body;

  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `INSERT INTO configuracion_empresa (
        empresa_id, razon_social, nit, direccion, telefono, resolucion_dian, regimen_iva, actualizado_en
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
      ON CONFLICT (empresa_id) DO UPDATE SET
        razon_social = EXCLUDED.razon_social,
        nit = EXCLUDED.nit,
        direccion = EXCLUDED.direccion,
        telefono = EXCLUDED.telefono,
        resolucion_dian = EXCLUDED.resolucion_dian,
        regimen_iva = EXCLUDED.regimen_iva,
        actualizado_en = NOW()
      RETURNING *`,
      [
        req.usuario.empresa_id,
        String(razon_social).trim(),
        String(nit).trim(),
        String(direccion).trim(),
        String(telefono).trim(),
        String(resolucion_dian).trim(),
        String(regimen_iva).trim()
      ]
    );
    return res.json(rows[0]);
  } catch (err) {
    console.error('Error guardando config empresa:', err);
    return res.status(500).json({ error: 'Error al guardar datos legales de la empresa' });
  }
});

router.delete('/borrar-empresa-completa', verificarAcceso(['ADMIN']), async (req, res) => {
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    await asegurarEsquemaFinanzas(client);

    const empId = req.usuario.empresa_id;
    const adminId = req.usuario.id;

    await client.query(`DELETE FROM movimientos_contables WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM seguimientos WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM productos_derivados WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM inventario_insumos WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM precios_lotes WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM precios_productos WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM lotes WHERE empresa_id = $1`, [empId]);
    await client.query(`DELETE FROM cuentas_temporales WHERE empresa_id = $1`, [empId]);

    await client.query(
      `DELETE FROM usuarios WHERE empresa_id = $1 AND id <> $2`,
      [empId, adminId]
    ).catch(() => {});

    await client.query('COMMIT');
    return res.json({ ok: true, mensaje: 'Toda la información y trabajadores de la empresa fueron eliminados.' });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error borrando empresa completa:', err);
    return res.status(500).json({ error: 'No se pudo borrar toda la información de la empresa' });
  } finally {
    if (client) client.release();
  }
});

router.get('/inventario-insumos', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT i.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre
       FROM inventario_insumos i
       LEFT JOIN lotes l ON l.id = i.lote_id
       WHERE i.empresa_id = $1
       ORDER BY i.actualizado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando inventario insumos:', err);
    return res.status(500).json({ error: 'Error al consultar inventario de insumos y mantenimiento' });
  }
});

router.post('/inventario-insumos', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const categoria = String(req.body.categoria || 'MANTENIMIENTO').trim().toUpperCase();
  const cantidad = Math.max(0, Number(req.body.cantidad || 0));
  const unidad = String(req.body.unidad || 'und').trim();
  const ubicacion = String(req.body.ubicacion || 'Bodega General').trim();
  const costoUnitario = Math.max(0, Number(req.body.costo_unitario || 0));
  const loteId = req.body.lote_id && isUuid(req.body.lote_id) ? req.body.lote_id : null;

  if (!nombre) {
    return res.status(400).json({ error: 'El nombre del insumo o elemento de mantenimiento es obligatorio' });
  }

  try {
    await asegurarEsquemaFinanzas(db);
    const id = req.body.id && isUuid(req.body.id) ? req.body.id : uuidv4();
    const { rows } = await db.query(
      `INSERT INTO inventario_insumos (
        id, empresa_id, lote_id, nombre, categoria, cantidad, unidad, ubicacion, costo_unitario, actualizado_en
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
      RETURNING *`,
      [id, req.usuario.empresa_id, loteId, nombre, categoria, cantidad, unidad, ubicacion, costoUnitario]
    );
    return res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Error creando insumo:', err);
    return res.status(500).json({ error: 'Error al guardar en inventario de mantenimiento/compras' });
  }
});

router.patch('/inventario-insumos/:id', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const ubicacion = req.body.ubicacion !== undefined ? String(req.body.ubicacion).trim() : null;
  const cantidad = req.body.cantidad !== undefined ? Math.max(0, Number(req.body.cantidad)) : null;

  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `UPDATE inventario_insumos
       SET ubicacion = COALESCE($1, ubicacion),
           cantidad = COALESCE($2, cantidad),
           actualizado_en = NOW()
       WHERE id = $3 AND empresa_id = $4
       RETURNING *`,
      [ubicacion, cantidad, req.params.id, req.usuario.empresa_id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Elemento de inventario no encontrado' });
    }
    return res.json(rows[0]);
  } catch (err) {
    console.error('Error actualizando insumo:', err);
    return res.status(500).json({ error: 'Error al actualizar ubicación o cantidad' });
  }
});

router.patch('/derivados/:id', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const ubicacion = req.body.ubicacion !== undefined ? String(req.body.ubicacion).trim() : null;
  const precioUnitario =
    req.body.precio_unitario !== undefined ? Math.max(0, Number(req.body.precio_unitario)) : null;

  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `UPDATE productos_derivados
       SET ubicacion = COALESCE($1, ubicacion),
           precio_unitario = COALESCE($2, precio_unitario)
       WHERE id = $3 AND empresa_id = $4
       RETURNING *`,
      [ubicacion, precioUnitario, req.params.id, req.usuario.empresa_id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Derivado no encontrado' });
    }
    return res.json(rows[0]);
  } catch (err) {
    console.error('Error actualizando derivado:', err);
    return res.status(500).json({ error: 'Error al actualizar derivado' });
  }
});

router.post(
  '/analizar-factura',
  verificarAcceso(['ADMIN', 'OPERARIO']),
  upload.single('factura'),
  async (req, res) => {
    try {
      await asegurarEsquemaFinanzas(db);
      const textoExtraido = String(req.body.texto_ocr || req.body.descripcion || '');
      const nombreArchivo = req.file?.originalname || String(req.body.nombre_archivo || '');
      const resultado = analizarTextoFactura(textoExtraido, nombreArchivo);

      return res.json({
        ...resultado,
        url_factura: req.file ? `/uploads/${req.file.filename}` : null,
        nombre_archivo: nombreArchivo
      });
    } catch (err) {
      console.error('Error analizando factura:', err);
      return res.status(500).json({ error: 'No se pudo analizar la factura' });
    }
  }
);

router.get('/cuentas-temporales', verificarAcceso(['ADMIN']), async (req, res) => {
  try {
    await asegurarEsquemaFinanzas(db);
    const { rows } = await db.query(
      `SELECT id, nombre, email, rol, duracion_tipo, duracion_cantidad, vence_en, activa, creado_en
       FROM cuentas_temporales
       WHERE empresa_id = $1
       ORDER BY creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error listando cuentas temporales:', err);
    return res.status(500).json({ error: 'Error al consultar cuentas temporales' });
  }
});

router.post('/cuentas-temporales', verificarAcceso(['ADMIN']), async (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const rol = ['OPERARIO', 'TECNICO'].includes(String(req.body.rol || '').toUpperCase())
    ? String(req.body.rol).toUpperCase()
    : 'OPERARIO';
  const duracionTipo = String(req.body.duracion_tipo || 'DIAS').toUpperCase() === 'MESES'
    ? 'MESES'
    : 'DIAS';
  const duracionCantidad = Math.max(1, Number(req.body.duracion_cantidad || 7));

  if (!nombre || !email) {
    return res.status(400).json({ error: 'Nombre y correo son obligatorios para la cuenta temporal' });
  }

  try {
    await asegurarEsquemaFinanzas(db);
    const id = uuidv4();
    const vence = new Date();
    if (duracionTipo === 'MESES') {
      vence.setMonth(vence.getMonth() + duracionCantidad);
    } else {
      vence.setDate(vence.getDate() + duracionCantidad);
    }

    const { rows } = await db.query(
      `INSERT INTO cuentas_temporales (
        id, empresa_id, nombre, email, rol, duracion_tipo, duracion_cantidad, vence_en, activa, creado_por
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9)
      RETURNING id, nombre, email, rol, duracion_tipo, duracion_cantidad, vence_en, activa, creado_en`,
      [id, req.usuario.empresa_id, nombre, email, rol, duracionTipo, duracionCantidad, vence.toISOString(), req.usuario.id]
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
    const { rowCount } = await db.query(
      `DELETE FROM cuentas_temporales WHERE id = $1 AND empresa_id = $2`,
      [req.params.id, req.usuario.empresa_id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Cuenta temporal no encontrada' });
    }
    return res.json({ ok: true, id: req.params.id });
  } catch (err) {
    console.error('Error eliminando cuenta temporal:', err);
    return res.status(500).json({ error: 'Error al eliminar cuenta temporal' });
  }
});

router.get('/derivados', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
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
    console.error('Error consultando productos derivados:', err);
    return res.status(500).json({ error: 'Error al consultar productos derivados' });
  }
});

router.post('/derivados', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const loteOrigenId = req.body.lote_origen_id && isUuid(req.body.lote_origen_id) ? req.body.lote_origen_id : null;
  const insumoBase = String(req.body.insumo_base || 'LECHE').toUpperCase();
  const cantidadInsumo = Math.max(0.01, Number(req.body.cantidad_insumo || 0));
  const nombreDerivado = String(req.body.nombre_derivado || '').trim();
  const cantidadDerivada = Math.max(0.01, Number(req.body.cantidad_derivada || 0));
  const unidad = String(req.body.unidad || 'und').trim();
  const precioUnitario = Math.max(0, Number(req.body.precio_unitario || 0));
  const ubicacion = String(req.body.ubicacion || 'Bodega Derivados').trim();
  const fecha = req.body.fecha || new Date().toISOString().slice(0, 10);

  if (!nombreDerivado) {
    return res.status(400).json({ error: 'Indica el nombre del producto derivado' });
  }

  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    await asegurarEsquemaFinanzas(client);

    const id = req.body.id && isUuid(req.body.id) ? req.body.id : uuidv4();
    const { rows } = await client.query(
      `INSERT INTO productos_derivados (
        id, empresa_id, lote_origen_id, insumo_base, cantidad_insumo,
        nombre_derivado, cantidad_derivada, unidad, precio_unitario, ubicacion, fecha, creado_por
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *`,
      [id, req.usuario.empresa_id, loteOrigenId, insumoBase, cantidadInsumo, nombreDerivado, cantidadDerivada, unidad, precioUnitario, ubicacion, fecha, req.usuario.id]
    );

    if (loteOrigenId) {
      await client.query(
        `INSERT INTO seguimientos (
          id, empresa_id, lote_id, usuario_id, autor_nombre, tipo_registro,
          valor_principal, alimento_kg, mortalidad, ingresos_animales, observaciones, fecha_registro
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,0,$8,$9)`,
        [
          uuidv4(),
          req.usuario.empresa_id,
          loteOrigenId,
          req.usuario.id,
          req.usuario.nombre,
          'DERIVADO',
          cantidadDerivada,
          `Derivado creado: ${cantidadDerivada} ${unidad} de ${nombreDerivado} en ${ubicacion} usando ${cantidadInsumo} de ${insumoBase}`,
          fecha
        ]
      );
    }

    await client.query('COMMIT');
    return res.status(201).json(rows[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error creando producto derivado:', err);
    return res.status(500).json({ error: 'Error al registrar producto derivado' });
  } finally {
    if (client) client.release();
  }
});

router.get('/precios', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    const [generales, porLote] = await Promise.all([
      obtenerPreciosGenerales(db, req.usuario.empresa_id),
      listarPreciosPorLote(db, req.usuario.empresa_id)
    ]);
    return res.json({ ...generales, por_lote: porLote });
  } catch (err) {
    console.error('Error consultando precios de productos:', err);
    return res.status(500).json({ error: 'Error al consultar precios de productos' });
  }
});

router.put('/precios', verificarAcceso(['ADMIN']), async (req, res) => {
  const loteId = req.body.lote_id ? String(req.body.lote_id).trim() : '';
  const precioLeche = Math.max(0, Number(req.body.precio_leche || 0));
  const precioHuevo = Math.max(0, Number(req.body.precio_huevo || 0));
  const precioCarneKg = Math.max(0, Number(req.body.precio_carne_kg || 0));

  try {
    await asegurarEsquemaFinanzas(db);

    if (loteId) {
      if (!isUuid(loteId)) {
        return res.status(400).json({ error: 'El identificador del lote no es válido' });
      }
      const { rows } = await db.query(
        `INSERT INTO precios_lotes (lote_id, empresa_id, precio_leche, precio_huevo, precio_carne_kg, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (lote_id) DO UPDATE SET
           precio_leche = EXCLUDED.precio_leche,
           precio_huevo = EXCLUDED.precio_huevo,
           precio_carne_kg = EXCLUDED.precio_carne_kg,
           actualizado_en = NOW()
         RETURNING lote_id, precio_leche, precio_huevo, precio_carne_kg`,
        [loteId, req.usuario.empresa_id, precioLeche, precioHuevo, precioCarneKg]
      );

      const porLote = await listarPreciosPorLote(db, req.usuario.empresa_id);
      return res.json({
        lote_id: loteId,
        precio_leche: Number(rows[0].precio_leche || 0),
        precio_huevo: Number(rows[0].precio_huevo || 0),
        precio_carne_kg: Number(rows[0].precio_carne_kg || 0),
        por_lote: porLote
      });
    }

    const { rows } = await db.query(
      `INSERT INTO precios_productos (empresa_id, precio_leche, precio_huevo, precio_carne_kg, actualizado_en)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (empresa_id) DO UPDATE SET
         precio_leche = EXCLUDED.precio_leche,
         precio_huevo = EXCLUDED.precio_huevo,
         precio_carne_kg = EXCLUDED.precio_carne_kg,
         actualizado_en = NOW()
       RETURNING empresa_id, precio_leche, precio_huevo, precio_carne_kg`,
      [req.usuario.empresa_id, precioLeche, precioHuevo, precioCarneKg]
    );

    const porLote = await listarPreciosPorLote(db, req.usuario.empresa_id);
    return res.json({
      empresa_id: req.usuario.empresa_id,
      precio_leche: Number(rows[0].precio_leche || 0),
      precio_huevo: Number(rows[0].precio_huevo || 0),
      precio_carne_kg: Number(rows[0].precio_carne_kg || 0),
      por_lote: porLote
    });
  } catch (err) {
    console.error('Error guardando precios de productos:', err);
    return res.status(500).json({ error: err.detail || err.message || 'Error al guardar precios' });
  }
});

router.get('/movimientos', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    const rows = await listarMovimientos(req.usuario.empresa_id);
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando movimientos:', err);
    return res.status(500).json({ error: 'Error al consultar movimientos financieros' });
  }
});

router.get('/gastos', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    const rows = await listarMovimientos(req.usuario.empresa_id);
    return res.json(rows);
  } catch (err) {
    console.error('Error consultando gastos:', err);
    return res.status(500).json({ error: 'Error al consultar gastos' });
  }
});

router.delete('/movimientos/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const resultado = await eliminarMovimientoYRevertir(client, req.usuario.empresa_id, req.params.id);
    await client.query('COMMIT');
    if (!resultado.eliminado) return res.status(404).json({ error: 'Movimiento no encontrado' });
    return res.json({ ok: true, id: req.params.id, lote: resultado.lote });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error eliminando movimiento:', err);
    return res.status(500).json({ error: 'Error al eliminar movimiento contable' });
  } finally {
    if (client) client.release();
  }
});

router.delete('/gastos/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const resultado = await eliminarMovimientoYRevertir(client, req.usuario.empresa_id, req.params.id);
    await client.query('COMMIT');
    if (!resultado.eliminado) return res.status(404).json({ error: 'Movimiento no encontrado' });
    return res.json({ ok: true, id: req.params.id, lote: resultado.lote });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error eliminando movimiento:', err);
    return res.status(500).json({ error: 'Error al eliminar movimiento contable' });
  } finally {
    if (client) client.release();
  }
});

router.post(
  '/gastos',
  verificarAcceso(['ADMIN', 'OPERARIO']),
  upload.single('factura'),
  async (req, res) => {
    const esOperario = req.usuario.rol === 'OPERARIO';
    const {
      id,
      lote_id,
      derivado_id,
      tipo = 'VENTA',
      producto_tipo,
      cantidad_producto = 0,
      categoria,
      descripcion,
      cantidad_animales = 0,
      peso_final_kg = 0,
      monto,
      fecha,
      ubicacion = '',
      productos_detectados,
      items_factura,
      iva_porcentaje = 0
    } = req.body;

    const tipoSolicitado = String(tipo || (esOperario ? 'VENTA' : 'GASTO')).toUpperCase();
    const tipoNormalizado = ['GASTO', 'COMPRA', 'VENTA', 'FACTURA'].includes(tipoSolicitado)
      ? tipoSolicitado
      : esOperario
        ? 'VENTA'
        : 'GASTO';

    const prodNorm = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO'].includes(
      String(producto_tipo || '').toUpperCase()
    )
      ? String(producto_tipo).toUpperCase()
      : null;

    const parseJsonArr = (val) => {
      if (!val) return [];
      if (Array.isArray(val)) return val;
      try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const listaProdDetectados = parseJsonArr(productos_detectados);
    const listaItemsFactura = parseJsonArr(items_factura);
    const esFacturaConItems =
      tipoNormalizado === 'FACTURA' || (!prodNorm && listaItemsFactura.length > 0);

    if (esOperario && !prodNorm && !esFacturaConItems) {
      return res.status(400).json({
        error:
          'El operario debe seleccionar un producto a vender (LECHE, HUEVO, CARNE o DERIVADO) o agregar ítems a la factura'
      });
    }

    const tipoParaGuardar =
      esOperario && !esFacturaConItems && prodNorm ? 'VENTA' : tipoNormalizado;

    const cantProd = Math.max(0, Number(cantidad_producto || 0));
    const cantAnimales = Math.max(
      0,
      Number(cantidad_animales || (tipoParaGuardar === 'VENTA' && prodNorm === 'CARNE' ? 1 : 0))
    );
    const pesoFinal = Math.max(0, Number(peso_final_kg || (prodNorm === 'CARNE' ? cantProd : 0)));

    let client;
    try {
      client = await db.connect();
      await client.query('BEGIN');
      await asegurarEsquemaFinanzas(client);

      let precioUnitario = 0;
      let montoCalculado = Number(monto || 0);
      let loteActualizado = null;
      let loteCodigo = '';
      const fechaMov = fecha || new Date().toISOString().slice(0, 10);

      // Si es factura con múltiples ítems, descontar inventario por cada ítem y validar disponibilidad/precio admin
      const itemsEnriquecidos = [];
      if (esFacturaConItems && listaItemsFactura.length > 0) {
        let sumaFactura = 0;

        for (const rawItem of listaItemsFactura) {
          const cantItem = Math.max(0, Number(rawItem.cantidad || 0));
          const pTipoItem = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO'].includes(
            String(rawItem.producto_tipo || '').toUpperCase()
          )
            ? String(rawItem.producto_tipo).toUpperCase()
            : null;
          const loteItemId =
            rawItem.lote_id && isUuid(rawItem.lote_id)
              ? rawItem.lote_id
              : lote_id && isUuid(lote_id)
                ? lote_id
                : null;
          const derItemId =
            rawItem.derivado_id && isUuid(rawItem.derivado_id)
              ? rawItem.derivado_id
              : derivado_id && isUuid(derivado_id)
                ? derivado_id
                : null;

          let precioItem = Math.max(0, Number(rawItem.precio_unitario || 0));

          if (pTipoItem === 'DERIVADO' && derItemId) {
            const dRes = await client.query(
              `SELECT * FROM productos_derivados WHERE id = $1 AND empresa_id = $2`,
              [derItemId, req.usuario.empresa_id]
            );
            if (dRes.rows.length === 0) {
              await client.query('ROLLBACK');
              return res.status(404).json({ error: 'Producto derivado de la factura no encontrado' });
            }
            const dRow = dRes.rows[0];
            const dispD = Number(dRow.cantidad_derivada || 0);
            if (cantItem <= 0 || cantItem > dispD) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `Stock insuficiente en inventario para ${dRow.nombre_derivado}: disponible ${dispD} ${dRow.unidad}`
              });
            }
            precioItem = Number(dRow.precio_unitario || 0);
            await client.query(
              `UPDATE productos_derivados
               SET cantidad_derivada = GREATEST(0, cantidad_derivada - $1)
               WHERE id = $2 AND empresa_id = $3`,
              [cantItem, derItemId, req.usuario.empresa_id]
            );
          } else if (pTipoItem && loteItemId) {
            const lRes = await client.query(
              `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
              [loteItemId, req.usuario.empresa_id]
            );
            if (lRes.rows.length === 0) {
              await client.query('ROLLBACK');
              return res.status(404).json({ error: 'Lote del ítem de factura no encontrado' });
            }
            const lRow = lRes.rows[0];
            const dispL = await calcularDisponibleBackend(
              client,
              req.usuario.empresa_id,
              loteItemId,
              pTipoItem,
              lRow
            );
            if (cantItem <= 0 || cantItem > dispL) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `Cantidad (${cantItem}) excede el inventario disponible de ${pTipoItem} en ${lRow.codigo} (${dispL})`
              });
            }
            const pLote = await obtenerPreciosLote(client, req.usuario.empresa_id, loteItemId);
            if (pTipoItem === 'LECHE') precioItem = pLote.precio_leche;
            if (pTipoItem === 'HUEVO') precioItem = pLote.precio_huevo;
            if (pTipoItem === 'CARNE') precioItem = pLote.precio_carne_kg;

            const tiposMap =
              pTipoItem === 'LECHE'
                ? ['LECHE_LITROS', 'LECHE']
                : pTipoItem === 'HUEVO'
                  ? ['HUEVOS', 'HUEVO']
                  : ['PESO_KG', 'CARNE_KG', 'CARNE'];

            await descontarEnSeguimientos(
              client,
              req.usuario.empresa_id,
              loteItemId,
              tiposMap,
              cantItem,
              fechaMov,
              req.usuario.nombre,
              `Factura (${cantItem} ${pTipoItem})`
            );

            await client.query(
              `UPDATE lotes
               SET valor_venta_total = COALESCE(valor_venta_total, 0) + $1
               WHERE id = $2 AND empresa_id = $3`,
              [Number((cantItem * precioItem).toFixed(2)), loteItemId, req.usuario.empresa_id]
            );
          }

          const subItem = Number((cantItem * precioItem).toFixed(2));
          sumaFactura += subItem;
          itemsEnriquecidos.push({
            producto: String(rawItem.producto || pTipoItem || 'Ítem').trim(),
            producto_tipo: pTipoItem,
            lote_id: loteItemId,
            derivado_id: derItemId,
            cantidad: cantItem,
            precio_unitario: precioItem,
            subtotal: subItem
          });
        }

        const ivaPct = Math.max(0, Number(iva_porcentaje || 0));
        montoCalculado = Number((sumaFactura * (1 + ivaPct / 100)).toFixed(2));
      } else if (tipoParaGuardar === 'VENTA' && prodNorm === 'DERIVADO') {
        if (!derivado_id || !isUuid(derivado_id)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Selecciona el producto derivado a vender' });
        }
        const derRes = await client.query(
          `SELECT * FROM productos_derivados WHERE id = $1 AND empresa_id = $2`,
          [derivado_id, req.usuario.empresa_id]
        );
        if (derRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Producto derivado no encontrado' });
        }
        const der = derRes.rows[0];
        const dispDer = Number(der.cantidad_derivada || 0);
        if (cantProd <= 0 || cantProd > dispDer) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `Cantidad inválida o superior al disponible del derivado (${dispDer} ${der.unidad})`
          });
        }
        precioUnitario = Number(der.precio_unitario || 0);
        if (precioUnitario <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'El producto derivado no tiene precio unitario configurado' });
        }
        montoCalculado = Number((cantProd * precioUnitario).toFixed(2));
        await client.query(
          `UPDATE productos_derivados
           SET cantidad_derivada = GREATEST(0, cantidad_derivada - $1)
           WHERE id = $2 AND empresa_id = $3`,
          [cantProd, derivado_id, req.usuario.empresa_id]
        );
      } else if (tipoParaGuardar === 'VENTA' && prodNorm) {
        const precios = await obtenerPreciosLote(client, req.usuario.empresa_id, lote_id || null);
        if (prodNorm === 'LECHE') precioUnitario = precios.precio_leche;
        if (prodNorm === 'HUEVO') precioUnitario = precios.precio_huevo;
        if (prodNorm === 'CARNE') precioUnitario = precios.precio_carne_kg;

        if (precioUnitario <= 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: `El administrador aún no ha configurado el precio de venta para ${prodNorm} en este lote`
          });
        }
        montoCalculado = Number((cantProd * precioUnitario).toFixed(2));
      }

      if (!prodNorm && !esFacturaConItems && (!descripcion || monto === undefined || monto === '')) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Descripción y monto son obligatorios' });
      }

      if (lote_id && isUuid(lote_id)) {
        const loteRes = await client.query(
          `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
          [lote_id, req.usuario.empresa_id]
        );
        if (loteRes.rows.length > 0) {
          const lote = loteRes.rows[0];
          loteCodigo = lote.codigo || '';

          if (!esFacturaConItems && tipoParaGuardar === 'VENTA' && prodNorm && prodNorm !== 'DERIVADO' && cantProd > 0) {
            const disponible = await calcularDisponibleBackend(
              client,
              req.usuario.empresa_id,
              lote_id,
              prodNorm,
              lote
            );
            if (cantProd > disponible) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                error: `La cantidad a vender (${cantProd}) excede lo disponible en el lote (${disponible}).`
              });
            }
          }

          let nuevaCant = Number(lote.cantidad_actual ?? lote.cantidad_inicial ?? 0);
          let nuevaVenta = Number(lote.valor_venta_total || 0);
          let nuevaCompra = Number(lote.costo_compra_total || 0);
          let nuevoPesoFin = Number(lote.peso_final_kg || 0);
          let nuevaCarneAprovechada = Number(lote.carne_aprovechada_kg || 0);

          if (!esFacturaConItems && tipoParaGuardar === 'VENTA') {
            if (prodNorm === 'CARNE') {
              const descAnimales = cantAnimales > 0 ? cantAnimales : 1;
              nuevaCant = Math.max(0, nuevaCant - descAnimales);
              nuevaCarneAprovechada += cantProd;
              nuevoPesoFin = pesoFinal > 0 ? pesoFinal : cantProd;
            } else if (!prodNorm && cantAnimales > 0) {
              nuevaCant = Math.max(0, nuevaCant - cantAnimales);
            }
            nuevaVenta += montoCalculado;
            if (!prodNorm && pesoFinal > 0) {
              nuevoPesoFin = pesoFinal;
            }
          } else if (tipoParaGuardar === 'COMPRA') {
            if (cantAnimales > 0) nuevaCant = nuevaCant + cantAnimales;
            nuevaCompra += montoCalculado;
          }

          const updRes = await client.query(
            `UPDATE lotes
             SET cantidad_actual = $1,
                 valor_venta_total = $2,
                 costo_compra_total = $3,
                 peso_final_kg = $4,
                 carne_aprovechada_kg = $5
             WHERE id = $6 AND empresa_id = $7
             RETURNING *`,
            [nuevaCant, nuevaVenta, nuevaCompra, nuevoPesoFin, nuevaCarneAprovechada, lote_id, req.usuario.empresa_id]
          );
          loteActualizado = updRes.rows[0];
        }
      }

      // Si es COMPRA o GASTO con ítems, registrar también en inventario_insumos con ubicación
      if (['COMPRA', 'GASTO'].includes(tipoParaGuardar)) {
        const itemsInsumos =
          itemsEnriquecidos.length > 0
            ? itemsEnriquecidos
            : listaItemsFactura.length > 0
              ? listaItemsFactura
              : [{
                  producto: String(descripcion || categoria || 'Insumo').trim(),
                  cantidad: cantProd > 0 ? cantProd : 1,
                  precio_unitario: montoCalculado
                }];

        for (const it of itemsInsumos) {
          if (!String(it.producto || '').trim()) continue;
          await client.query(
            `INSERT INTO inventario_insumos (
              id, empresa_id, lote_id, nombre, categoria, cantidad, unidad, ubicacion, costo_unitario, actualizado_en
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())`,
            [
              uuidv4(),
              req.usuario.empresa_id,
              lote_id && isUuid(lote_id) ? lote_id : null,
              String(it.producto).trim(),
              String(categoria || 'MANTENIMIENTO').toUpperCase(),
              Math.max(1, Number(it.cantidad || 1)),
              'und',
              String(ubicacion || 'Bodega de Insumos y Mantenimiento').trim(),
              Number(it.precio_unitario || montoCalculado || 0)
            ]
          );
        }
      }

      const movId = id && isUuid(id) ? id : uuidv4();
      const urlFactura = req.file ? `/uploads/${req.file.filename}` : null;
      const descFinal = String(descripcion || 'Movimiento').trim();
      const catFinal =
        categoria ||
        (esFacturaConItems
          ? 'FACTURA_VENTA'
          : prodNorm
            ? `VENTA_${prodNorm}`
            : tipoParaGuardar);

      const itemsFinalesParaGuardar =
        itemsEnriquecidos.length > 0 ? itemsEnriquecidos : listaItemsFactura;

      const { rows } = await client.query(
        `INSERT INTO movimientos_contables (
          id, empresa_id, lote_id, derivado_id, tipo, categoria, producto_tipo, cantidad_producto,
          precio_unitario, ubicacion, descripcion, cantidad_animales, peso_final_kg, monto,
          url_factura, fecha, creado_por, productos_detectados, items_factura
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          tipo = EXCLUDED.tipo,
          categoria = EXCLUDED.categoria,
          producto_tipo = EXCLUDED.producto_tipo,
          derivado_id = EXCLUDED.derivado_id,
          cantidad_producto = EXCLUDED.cantidad_producto,
          precio_unitario = EXCLUDED.precio_unitario,
          ubicacion = EXCLUDED.ubicacion,
          descripcion = EXCLUDED.descripcion,
          cantidad_animales = EXCLUDED.cantidad_animales,
          peso_final_kg = EXCLUDED.peso_final_kg,
          monto = EXCLUDED.monto,
          fecha = EXCLUDED.fecha,
          productos_detectados = EXCLUDED.productos_detectados,
          items_factura = EXCLUDED.items_factura
        RETURNING *`,
        [
          movId,
          req.usuario.empresa_id,
          lote_id && isUuid(lote_id) ? lote_id : null,
          derivado_id && isUuid(derivado_id) ? derivado_id : null,
          tipoParaGuardar,
          catFinal,
          prodNorm,
          cantProd,
          precioUnitario,
          String(ubicacion || '').trim(),
          descFinal,
          cantAnimales,
          pesoFinal,
          montoCalculado,
          urlFactura,
          fechaMov,
          req.usuario.id,
          JSON.stringify(listaProdDetectados),
          JSON.stringify(itemsFinalesParaGuardar)
        ]
      );

      if (!esFacturaConItems && tipoParaGuardar === 'VENTA' && lote_id && isUuid(lote_id)) {
        await client.query(
          `INSERT INTO seguimientos (
            id, empresa_id, lote_id, usuario_id, autor_nombre, tipo_registro,
            valor_principal, alimento_kg, mortalidad, ingresos_animales, observaciones, fecha_registro
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,$8,$9,$10)
          ON CONFLICT (id) DO NOTHING`,
          [
            uuidv4(),
            req.usuario.empresa_id,
            lote_id,
            req.usuario.id,
            req.usuario.nombre,
            prodNorm ? `VENTA_${prodNorm}` : 'VENTA_ANIMAL',
            prodNorm ? cantProd : pesoFinal > 0 ? pesoFinal : montoCalculado,
            prodNorm === 'CARNE' ? -(cantAnimales > 0 ? cantAnimales : 1) : 0,
            `${descFinal} ($${montoCalculado.toLocaleString()})`,
            fechaMov
          ]
        );
      }

      await client.query('COMMIT');
      return res.status(201).json({
        movimiento: { ...rows[0], lote_codigo: loteCodigo },
        ...rows[0],
        lote_codigo: loteCodigo,
        lote: loteActualizado
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('Error registrando movimiento:', err);
      return res.status(500).json({ error: err.detail || err.message || 'Error al registrar movimiento' });
    } finally {
      if (client) client.release();
    }
  }
);

router.post('/sync', verificarAcceso(['ADMIN', 'OPERARIO']), async (req, res) => {
  const { gastos = [], movimientos = [] } = req.body;
  const lista = movimientos.length > 0 ? movimientos : gastos;
  const esOperario = req.usuario.rol === 'OPERARIO';

  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');

    for (const m of lista) {
      if (!m) continue;
      const movId = m.id && isUuid(m.id) ? m.id : uuidv4();
      const tipoSolicitado = String(m.tipo || (esOperario ? 'VENTA' : 'GASTO')).toUpperCase();
      const tipoNormalizado = ['GASTO', 'COMPRA', 'VENTA', 'FACTURA'].includes(tipoSolicitado)
        ? tipoSolicitado
        : esOperario
          ? 'VENTA'
          : 'GASTO';
      const prodNorm = ['LECHE', 'HUEVO', 'CARNE', 'DERIVADO'].includes(
        String(m.producto_tipo || '').toUpperCase()
      )
        ? String(m.producto_tipo).toUpperCase()
        : null;
      const cantProd = Math.max(0, Number(m.cantidad_producto || 0));
      const montoNum = Number(m.monto || 0);

      await client.query(
        `INSERT INTO movimientos_contables (
          id, empresa_id, lote_id, derivado_id, tipo, categoria, producto_tipo, cantidad_producto,
          precio_unitario, ubicacion, descripcion, cantidad_animales, peso_final_kg, monto,
          url_factura, fecha, creado_por, items_factura
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
        ON CONFLICT (id) DO NOTHING`,
        [
          movId,
          req.usuario.empresa_id,
          m.lote_id && isUuid(m.lote_id) ? m.lote_id : null,
          m.derivado_id && isUuid(m.derivado_id) ? m.derivado_id : null,
          tipoNormalizado,
          m.categoria || 'GENERAL',
          prodNorm,
          cantProd,
          Number(m.precio_unitario || 0),
          String(m.ubicacion || '').trim(),
          String(m.descripcion || 'Movimiento offline').trim(),
          Math.max(0, Number(m.cantidad_animales || 0)),
          Math.max(0, Number(m.peso_final_kg || 0)),
          montoNum,
          m.url_factura || null,
          m.fecha || new Date().toISOString().slice(0, 10),
          req.usuario.id,
          JSON.stringify(Array.isArray(m.items_factura) ? m.items_factura : [])
        ]
      );
    }

    await client.query('COMMIT');
    return res.json({ ok: true, sincronizados: lista.length });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error en /finanzas/sync:', err);
    return res.status(500).json({ error: 'Error al sincronizar movimientos financieros' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
