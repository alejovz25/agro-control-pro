const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const { verificarAcceso } = require('../middlewares/auth');

const router = express.Router();

router.get('/', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM lotes WHERE empresa_id = $1 ORDER BY creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error listando lotes:', err);
    return res.status(500).json({ error: 'Error al consultar lotes' });
  }
});

router.get('/seguimientos', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT s.*, l.codigo AS lote_codigo, l.nombre AS lote_nombre
       FROM seguimientos s
       LEFT JOIN lotes l ON l.id = s.lote_id
       WHERE s.empresa_id = $1
       ORDER BY s.fecha_registro DESC, s.creado_en DESC`,
      [req.usuario.empresa_id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('Error listando seguimientos:', err);
    return res.status(500).json({ error: 'Error al consultar seguimientos' });
  }
});

// Eliminar un registro (seguimiento) específico de un lote y revertir su impacto en el lote
router.delete('/seguimientos/:id', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  const { id } = req.params;
  let client;

  try {
    client = await db.connect();
    await client.query('BEGIN');

    const segRes = await client.query(
      `SELECT * FROM seguimientos WHERE id = $1 AND empresa_id = $2`,
      [id, req.usuario.empresa_id]
    );

    if (segRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Registro del lote no encontrado' });
    }

    const seg = segRes.rows[0];
    const esAdmin = req.usuario.rol === 'ADMIN';
    if (!esAdmin && seg.usuario_id && seg.usuario_id !== req.usuario.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Solo el administrador o el autor puede eliminar este registro' });
    }

    const loteRes = await client.query(
      `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
      [seg.lote_id, req.usuario.empresa_id]
    );

    let loteActualizado = null;
    if (loteRes.rows.length > 0) {
      const lote = loteRes.rows[0];
      const ing = Number(seg.ingresos_animales || 0);
      const mort = Number(seg.mortalidad || 0);
      const cantRevertida = Math.max(
        0,
        Number(lote.cantidad_actual ?? lote.cantidad_inicial ?? 0) - ing + mort
      );

      let nuevoPesoFinal = Number(lote.peso_final_kg || 0);
      if (seg.tipo_registro === 'PESO_KG' && Number(seg.valor_principal || 0) === nuevoPesoFinal) {
        const prevPesoRes = await client.query(
          `SELECT valor_principal
           FROM seguimientos
           WHERE lote_id = $1 AND empresa_id = $2 AND tipo_registro = 'PESO_KG' AND id <> $3
           ORDER BY fecha_registro DESC, creado_en DESC
           LIMIT 1`,
          [seg.lote_id, req.usuario.empresa_id, id]
        );
        nuevoPesoFinal = prevPesoRes.rows.length > 0 ? Number(prevPesoRes.rows[0].valor_principal || 0) : 0;
      }

      const updRes = await client.query(
        `UPDATE lotes
         SET cantidad_actual = $1, peso_final_kg = $2
         WHERE id = $3 AND empresa_id = $4
         RETURNING *`,
        [cantRevertida, nuevoPesoFinal, seg.lote_id, req.usuario.empresa_id]
      );
      loteActualizado = updRes.rows[0];
    }

    await client.query(
      `DELETE FROM seguimientos WHERE id = $1 AND empresa_id = $2`,
      [id, req.usuario.empresa_id]
    );

    await client.query('COMMIT');
    return res.json({ ok: true, id, lote: loteActualizado });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error eliminando registro de lote:', err);
    return res.status(500).json({ error: 'Error al eliminar el registro del lote' });
  } finally {
    if (client) client.release();
  }
});

// Borrar toda la información operativa y contable de la empresa (conserva usuarios y empresas)
router.delete('/reset-datos', verificarAcceso(['ADMIN']), async (req, res) => {
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    await client.query(`DELETE FROM seguimientos WHERE empresa_id = $1`, [req.usuario.empresa_id]);
    await client.query(`DELETE FROM movimientos_contables WHERE empresa_id = $1`, [
      req.usuario.empresa_id
    ]);
    await client.query(`DELETE FROM lotes WHERE empresa_id = $1`, [req.usuario.empresa_id]);
    await client.query('COMMIT');
    return res.json({
      ok: true,
      mensaje: 'Toda la información de lotes, seguimientos y contabilidad fue eliminada.'
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error al reiniciar datos de la empresa:', err);
    return res.status(500).json({ error: 'Error al eliminar la información de la empresa' });
  } finally {
    if (client) client.release();
  }
});

// Eliminar un lote específico
router.delete('/:id', verificarAcceso(['ADMIN']), async (req, res) => {
  const { id } = req.params;
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM seguimientos WHERE lote_id = $1 AND empresa_id = $2`,
      [id, req.usuario.empresa_id]
    );
    await client.query(
      `DELETE FROM movimientos_contables WHERE lote_id = $1 AND empresa_id = $2`,
      [id, req.usuario.empresa_id]
    );
    const delRes = await client.query(
      `DELETE FROM lotes WHERE id = $1 AND empresa_id = $2 RETURNING id`,
      [id, req.usuario.empresa_id]
    );
    await client.query('COMMIT');

    if (delRes.rows.length === 0) {
      return res.status(404).json({ error: 'Lote no encontrado' });
    }
    return res.json({ ok: true, id });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error eliminando lote:', err);
    return res.status(500).json({ error: 'Error al eliminar el lote' });
  } finally {
    if (client) client.release();
  }
});

router.post('/', verificarAcceso(['ADMIN']), async (req, res) => {
  const {
    id,
    codigo,
    nombre,
    especie,
    cantidad_inicial,
    cantidad_actual,
    peso_inicial_animal_kg = 0,
    peso_final_kg = 0,
    carne_aprovechada_kg = 0,
    costo_compra_total = 0,
    valor_venta_total = 0,
    fecha_inicio,
    estado = 'ACTIVO'
  } = req.body;

  if (!codigo || !nombre || !especie || !fecha_inicio) {
    return res.status(400).json({ error: 'Código, nombre, especie y fecha de inicio son obligatorios' });
  }

  const loteId = id || uuidv4();
  const cantIni = Math.max(0, Number(cantidad_inicial || 0));
  const cantAct =
    cantidad_actual !== undefined ? Math.max(0, Number(cantidad_actual)) : cantIni;
  const pesoIniAnimal = Number(peso_inicial_animal_kg || 0);
  const pesoFin = Number(peso_final_kg || 0);
  const carneAprov = Number(carne_aprovechada_kg || 0);
  const costoCompra = Number(costo_compra_total || 0);
  const valorVenta = Number(valor_venta_total || 0);

  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO lotes (
        id, empresa_id, codigo, nombre, especie, cantidad_inicial, cantidad_actual,
        peso_inicial_animal_kg, peso_final_kg, carne_aprovechada_kg, costo_compra_total,
        valor_venta_total, fecha_inicio, estado
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        codigo = EXCLUDED.codigo,
        nombre = EXCLUDED.nombre,
        especie = EXCLUDED.especie,
        cantidad_actual = EXCLUDED.cantidad_actual,
        peso_inicial_animal_kg = EXCLUDED.peso_inicial_animal_kg,
        peso_final_kg = EXCLUDED.peso_final_kg,
        carne_aprovechada_kg = EXCLUDED.carne_aprovechada_kg,
        costo_compra_total = EXCLUDED.costo_compra_total,
        valor_venta_total = EXCLUDED.valor_venta_total,
        estado = EXCLUDED.estado
      RETURNING *`,
      [
        loteId,
        req.usuario.empresa_id,
        String(codigo).trim(),
        String(nombre).trim(),
        String(especie).trim(),
        cantIni,
        cantAct,
        pesoIniAnimal,
        pesoFin,
        carneAprov,
        costoCompra,
        valorVenta,
        fecha_inicio,
        estado
      ]
    );

    if (costoCompra > 0) {
      await client.query(
        `INSERT INTO movimientos_contables (
          id, empresa_id, lote_id, tipo, categoria, descripcion, cantidad_animales,
          peso_final_kg, monto, fecha, creado_por
        )
        VALUES ($1,$2,$3,'COMPRA','COMPRA_LOTE',$4,$5,0,$6,$7,$8)
        ON CONFLICT (id) DO UPDATE SET monto = EXCLUDED.monto`,
        [
          uuidv4(),
          req.usuario.empresa_id,
          loteId,
          `Compra lote ${String(codigo).trim()} - ${String(nombre).trim()}`,
          cantIni,
          costoCompra,
          fecha_inicio,
          req.usuario.id
        ]
      );
    }

    await client.query('COMMIT');
    return res.status(201).json(rows[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error creando lote:', err);
    return res.status(500).json({ error: err.detail || err.message || 'Error al crear lote' });
  } finally {
    if (client) client.release();
  }
});

router.post('/seguimientos', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  const {
    id,
    lote_id,
    tipo_registro,
    valor_principal = 0,
    alimento_kg = 0,
    mortalidad = 0,
    ingresos_animales = 0,
    observaciones = '',
    fecha_registro
  } = req.body;

  if (!lote_id) {
    return res.status(400).json({ error: 'lote_id es obligatorio' });
  }

  const esTecnico = req.usuario.rol === 'TECNICO';
  const tipoFinal = esTecnico ? 'SANIDAD' : tipo_registro || 'PESO_KG';
  const esSanidad = tipoFinal === 'SANIDAD';

  const segId = id || uuidv4();
  const mort = esSanidad ? 0 : Math.max(0, Number(mortalidad || 0));
  const ing = esSanidad ? 0 : Math.max(0, Number(ingresos_animales || 0));
  const val = esSanidad ? 0 : Number(valor_principal || 0);
  const alim = esSanidad ? 0 : Number(alimento_kg || 0);
  const fecha = fecha_registro || new Date().toISOString().slice(0, 10);

  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');

    const loteRes = await client.query(
      `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
      [lote_id, req.usuario.empresa_id]
    );
    if (loteRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'El lote seleccionado no existe' });
    }

    const lote = loteRes.rows[0];
    const nuevaCantidad = Math.max(0, Number(lote.cantidad_actual || 0) + ing - mort);
    const nuevoPesoFinal =
      tipoFinal === 'PESO_KG' && val > 0 ? val : Number(lote.peso_final_kg || 0);

    await client.query(
      `UPDATE lotes SET cantidad_actual = $1, peso_final_kg = $2 WHERE id = $3`,
      [nuevaCantidad, nuevoPesoFinal, lote_id]
    );

    const { rows } = await client.query(
      `INSERT INTO seguimientos (
        id, empresa_id, lote_id, usuario_id, autor_nombre, tipo_registro,
        valor_principal, alimento_kg, mortalidad, ingresos_animales, observaciones, fecha_registro
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET
        tipo_registro = EXCLUDED.tipo_registro,
        valor_principal = EXCLUDED.valor_principal,
        alimento_kg = EXCLUDED.alimento_kg,
        mortalidad = EXCLUDED.mortalidad,
        ingresos_animales = EXCLUDED.ingresos_animales,
        observaciones = EXCLUDED.observaciones,
        fecha_registro = EXCLUDED.fecha_registro
      RETURNING *`,
      [
        segId,
        req.usuario.empresa_id,
        lote_id,
        req.usuario.id,
        req.usuario.nombre,
        tipoFinal,
        val,
        alim,
        mort,
        ing,
        String(observaciones || '').trim(),
        fecha
      ]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      seguimiento: rows[0],
      cantidad_actual: nuevaCantidad,
      peso_final_kg: nuevoPesoFinal
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error guardando seguimiento:', err);
    return res.status(500).json({ error: 'Error al guardar seguimiento' });
  } finally {
    if (client) client.release();
  }
});

router.post('/sync', verificarAcceso(['ADMIN', 'TECNICO', 'OPERARIO']), async (req, res) => {
  const { seguimientos = [], lotes = [] } = req.body;
  const esTecnico = req.usuario.rol === 'TECNICO';
  let client;

  try {
    client = await db.connect();
    await client.query('BEGIN');

    for (const l of lotes) {
      if (!l?.id || req.usuario.rol !== 'ADMIN') continue;
      await client.query(
        `INSERT INTO lotes (
          id, empresa_id, codigo, nombre, especie, cantidad_inicial, cantidad_actual,
          peso_inicial_animal_kg, peso_final_kg, carne_aprovechada_kg, costo_compra_total,
          valor_venta_total, fecha_inicio, estado
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO UPDATE SET
          cantidad_actual = EXCLUDED.cantidad_actual,
          peso_final_kg = EXCLUDED.peso_final_kg,
          carne_aprovechada_kg = EXCLUDED.carne_aprovechada_kg,
          valor_venta_total = EXCLUDED.valor_venta_total`,
        [
          l.id,
          req.usuario.empresa_id,
          l.codigo,
          l.nombre,
          l.especie,
          Number(l.cantidad_inicial || 0),
          Number(l.cantidad_actual ?? l.cantidad_inicial ?? 0),
          Number(l.peso_inicial_animal_kg || 0),
          Number(l.peso_final_kg || 0),
          Number(l.carne_aprovechada_kg || 0),
          Number(l.costo_compra_total || 0),
          Number(l.valor_venta_total || 0),
          l.fecha_inicio || new Date().toISOString().slice(0, 10),
          l.estado || 'ACTIVO'
        ]
      );
    }

    for (const s of seguimientos) {
      if (!s?.id || !s?.lote_id) continue;
      const loteRes = await client.query(
        `SELECT * FROM lotes WHERE id = $1 AND empresa_id = $2`,
        [s.lote_id, req.usuario.empresa_id]
      );
      if (loteRes.rows.length === 0) continue;

      const existeSeg = await client.query(`SELECT id FROM seguimientos WHERE id = $1`, [s.id]);
      if (existeSeg.rows.length > 0) continue;

      const tipoFinal = esTecnico ? 'SANIDAD' : s.tipo_registro || 'PESO_KG';
      const esSanidad = tipoFinal === 'SANIDAD';
      const mort = esSanidad ? 0 : Math.max(0, Number(s.mortalidad || 0));
      const ing = esSanidad ? 0 : Math.max(0, Number(s.ingresos_animales || 0));
      const val = esSanidad ? 0 : Number(s.valor_principal || 0);
      const alim = esSanidad ? 0 : Number(s.alimento_kg || 0);
      const lote = loteRes.rows[0];
      const nuevaCant = Math.max(0, Number(lote.cantidad_actual || 0) + ing - mort);
      const nuevoPesoFinal =
        tipoFinal === 'PESO_KG' && val > 0 ? val : Number(lote.peso_final_kg || 0);

      await client.query(
        `UPDATE lotes SET cantidad_actual = $1, peso_final_kg = $2 WHERE id = $3`,
        [nuevaCant, nuevoPesoFinal, s.lote_id]
      );

      await client.query(
        `INSERT INTO seguimientos (
          id, empresa_id, lote_id, usuario_id, autor_nombre, tipo_registro,
          valor_principal, alimento_kg, mortalidad, ingresos_animales, observaciones, fecha_registro
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          s.id,
          req.usuario.empresa_id,
          s.lote_id,
          req.usuario.id,
          s.autor_nombre || req.usuario.nombre,
          tipoFinal,
          val,
          alim,
          mort,
          ing,
          String(s.observaciones || '').trim(),
          s.fecha_registro || new Date().toISOString().slice(0, 10)
        ]
      );
    }

    await client.query('COMMIT');
    return res.json({ ok: true, sincronizados: seguimientos.length });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Error en /lotes/sync:', err);
    return res.status(500).json({ error: 'Error al sincronizar seguimientos' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
