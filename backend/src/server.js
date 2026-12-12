const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Parser ligero para peticiones multipart/form-data sin dependencias externas
app.use((req, res, next) => {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('multipart/form-data')) return next();

  const boundaryMatch = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) return next();
  const boundary = boundaryMatch[1] || boundaryMatch[2];

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    try {
      const raw = Buffer.concat(chunks).toString('latin1');
      const partes = raw.split(`--${boundary}`);
      const fields = {};

      for (const parte of partes) {
        if (!parte || parte === '--' || parte === '--\r\n') continue;
        const sepIdx = parte.indexOf('\r\n\r\n');
        if (sepIdx === -1) continue;

        const headersStr = parte.slice(0, sepIdx);
        let bodyStr = parte.slice(sepIdx + 4);
        if (bodyStr.endsWith('\r\n')) bodyStr = bodyStr.slice(0, -2);
        if (bodyStr.endsWith('--')) bodyStr = bodyStr.slice(0, -2);

        const nameMatch = headersStr.match(/name="([^"]+)"/i);
        if (!nameMatch) continue;
        const fieldName = nameMatch[1];

        const isFile = /filename="/i.test(headersStr);
        if (isFile) {
          const fileMatch = headersStr.match(/filename="([^"]*)"/i);
          fields[fieldName] = {
            originalname: fileMatch ? fileMatch[1] : 'adjunto',
            size: Buffer.byteLength(bodyStr, 'latin1')
          };
        } else {
          fields[fieldName] = Buffer.from(bodyStr, 'latin1').toString('utf8');
        }
      }

      req.body = { ...(req.body || {}), ...fields };
    } catch {
      // Si falla el parseo multipart, continúa con req.body existente
    }
    next();
  });
});

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_FILE = path.join(DATA_DIR, 'agrocontrol_db.json');

function crearEstadoInicial() {
  const empresaId = 'emp-default-01';
  return {
    empresas: [
      {
        id: empresaId,
        razon_social: 'AGROPECUARIA EL CAMPO S.A.S.',
        nit: '900.123.456-7',
        direccion: 'Vereda La Clara, Km 4, Córdoba, Colombia',
        telefono: '300 000 0000',
        resolucion_dian: 'Resolución DIAN No. 18764000000001 • Rango 1 al 10000',
        regimen_iva: 'Responsable de IVA - Régimen Ordinario'
      }
    ],
    usuarios: [
      {
        id: 'usr-admin-01',
        empresa_id: empresaId,
        nombre: 'Administrador General',
        email: 'admin@agrocontrol.com',
        password: '1234',
        rol: 'ADMIN'
      }
    ],
    lotes: [],
    seguimientos: [],
    movimientos: [],
    preciosPorLote: {},
    derivados: [],
    inventarioMantenimiento: [],
    cuentasTemporales: []
  };
}

function leerDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const inicial = crearEstadoInicial();
      escribirDb(inicial);
      return inicial;
    }
    const contenido = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(contenido);
    const base = crearEstadoInicial();
    return {
      ...base,
      ...parsed,
      empresas: Array.isArray(parsed.empresas) ? parsed.empresas : base.empresas,
      usuarios: Array.isArray(parsed.usuarios) ? parsed.usuarios : base.usuarios,
      lotes: Array.isArray(parsed.lotes) ? parsed.lotes : [],
      seguimientos: Array.isArray(parsed.seguimientos) ? parsed.seguimientos : [],
      movimientos: Array.isArray(parsed.movimientos) ? parsed.movimientos : [],
      preciosPorLote:
        parsed.preciosPorLote && typeof parsed.preciosPorLote === 'object'
          ? parsed.preciosPorLote
          : {},
      derivados: Array.isArray(parsed.derivados) ? parsed.derivados : [],
      inventarioMantenimiento: Array.isArray(parsed.inventarioMantenimiento)
        ? parsed.inventarioMantenimiento
        : [],
      cuentasTemporales: Array.isArray(parsed.cuentasTemporales) ? parsed.cuentasTemporales : []
    };
  } catch {
    return crearEstadoInicial();
  }
}

function escribirDb(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function crearToken(usuario) {
  const payload = Buffer.from(
    JSON.stringify({
      id: usuario.id,
      empresa_id: usuario.empresa_id,
      email: usuario.email,
      rol: usuario.rol,
      iat: Date.now()
    })
  ).toString('base64url');
  const firma = crypto
    .createHmac('sha256', process.env.JWT_SECRET || 'agrocontrol-secreto-2026')
    .update(payload)
    .digest('base64url');
  return `${payload}.${firma}`;
}

function verificarToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const partes = token.split('.');
  if (partes.length !== 2) return null;
  const [payload, firma] = partes;
  const esperada = crypto
    .createHmac('sha256', process.env.JWT_SECRET || 'agrocontrol-secreto-2026')
    .update(payload)
    .digest('base64url');
  if (firma !== esperada) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function authMiddleware(req, res, next) {
  const sesion = verificarToken(req.headers.authorization);
  const db = leerDb();
  if (sesion) {
    const u = db.usuarios.find((x) => x.id === sesion.id) || sesion;
    req.usuario = u;
    req.empresaId = u.empresa_id || db.empresas[0]?.id || 'emp-default-01';
    return next();
  }
  // Si el usuario entra en modo local sin token o con token de prueba, usa la empresa activa
  req.usuario = db.usuarios[0] || { id: 'usr-admin-01', nombre: 'Usuario', rol: 'ADMIN' };
  req.empresaId = req.usuario.empresa_id || db.empresas[0]?.id || 'emp-default-01';
  next();
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, status: 'online' });
});

// --- AUTENTICACIÓN Y CUENTAS ---
app.post('/api/auth/registro', (req, res) => {
  const db = leerDb();
  const nombre = String(req.body.nombre || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '1234');
  const razonSocial = String(req.body.razon_social || req.body.empresa || '').trim();
  const nit = String(req.body.nit || '900.000.000-0').trim();
  const direccion = String(req.body.direccion || 'Colombia').trim();
  const telefono = String(req.body.telefono || '').trim();

  if (!email) {
    return res.status(400).json({ error: 'El correo es obligatorio' });
  }

  const existente = db.usuarios.find((u) => u.email === email);
  if (existente) {
    return res.status(409).json({ error: 'Ese correo ya está registrado' });
  }

  const empresaId = `emp-${crypto.randomUUID()}`;
  const nuevaEmpresa = {
    id: empresaId,
    razon_social: razonSocial || nombre || 'Empresa Agropecuaria',
    nit,
    direccion,
    telefono,
    resolucion_dian: 'Resolución DIAN No. 18764000000001 • Rango 1 al 10000',
    regimen_iva: 'Responsable de IVA - Régimen Ordinario'
  };

  const nuevoUsuario = {
    id: `usr-${crypto.randomUUID()}`,
    empresa_id: empresaId,
    nombre: nombre || email.split('@')[0],
    email,
    password,
    rol: 'ADMIN'
  };

  db.empresas.push(nuevaEmpresa);
  db.usuarios.push(nuevoUsuario);
  escribirDb(db);

  const token = crearToken(nuevoUsuario);
  const { password: _, ...usuarioSinPass } = nuevoUsuario;
  res.status(201).json({
    token,
    usuario: usuarioSinPass,
    empresa: nuevaEmpresa
  });
});

app.post('/api/auth/login', (req, res) => {
  const db = leerDb();
  const email = String(req.body.email || req.body.correo || '')
    .trim()
    .toLowerCase();
  const password = String(req.body.password || '');

  const usuario = db.usuarios.find((u) => u.email === email);
  if (!usuario) {
    return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  }
  if (password && usuario.password && usuario.password !== password) {
    return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  }

  const empresa = db.empresas.find((e) => e.id === usuario.empresa_id) || db.empresas[0] || {};
  const token = crearToken(usuario);
  const { password: _, ...usuarioSinPass } = usuario;

  res.json({
    token,
    usuario: usuarioSinPass,
    empresa
  });
});

// Crear miembro / trabajador de la empresa
function manejarCrearTrabajador(req, res) {
  const db = leerDb();
  const empresaId = req.empresaId;
  const nombre = String(req.body.nombre || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '1234');
  const rol = String(req.body.rol || 'OPERARIO').toUpperCase();

  if (!nombre || !email) {
    return res.status(400).json({ error: 'Nombre y correo son obligatorios' });
  }

  const yaExiste = db.usuarios.find((u) => u.email === email && u.empresa_id === empresaId);
  if (yaExiste) {
    const { password: _, ...sinPass } = yaExiste;
    return res.status(200).json({ usuario: sinPass, trabajador: sinPass });
  }

  const nuevo = {
    id: `usr-${crypto.randomUUID()}`,
    empresa_id: empresaId,
    nombre,
    email,
    password,
    rol: ['ADMIN', 'OPERARIO', 'TECNICO'].includes(rol) ? rol : 'OPERARIO'
  };

  db.usuarios.push(nuevo);
  escribirDb(db);

  const { password: _, ...sinPass } = nuevo;
  res.status(201).json({ usuario: sinPass, trabajador: sinPass });
}

app.post('/api/auth/trabajadores', authMiddleware, manejarCrearTrabajador);
app.post('/api/usuarios', authMiddleware, manejarCrearTrabajador);
app.post('/api/personal', authMiddleware, manejarCrearTrabajador);

function manejarListarTrabajadores(req, res) {
  const db = leerDb();
  const lista = db.usuarios
    .filter((u) => u.empresa_id === req.empresaId)
    .map(({ password: _, ...u }) => u);
  res.json({ usuarios: lista, trabajadores: lista });
}

app.get('/api/auth/trabajadores', authMiddleware, manejarListarTrabajadores);
app.get('/api/usuarios', authMiddleware, manejarListarTrabajadores);
app.get('/api/personal', authMiddleware, manejarListarTrabajadores);

app.delete('/api/finanzas/usuarios/:id', authMiddleware, (req, res) => {
  const db = leerDb();
  db.usuarios = db.usuarios.filter(
    (u) => !(u.id === req.params.id && u.empresa_id === req.empresaId)
  );
  escribirDb(db);
  res.json({ ok: true });
});

// --- LOTES Y SEGUIMIENTOS ---
app.get('/api/lotes', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.lotes.filter((l) => l.empresa_id === req.empresaId));
});

app.post('/api/lotes', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const id = String(b.id || `lot-${crypto.randomUUID()}`);

  const cantInicial = Math.max(1, Number(b.cantidad_inicial || 1));
  const pesoProm = Math.max(0, Number(b.peso_promedio_kg ?? b.peso_inicial_animal_kg ?? 0));

  const lote = {
    id,
    empresa_id: req.empresaId,
    codigo: String(b.codigo || `LOT-${Date.now().toString().slice(-4)}`).trim(),
    nombre: String(b.nombre || b.codigo || 'Lote').trim(),
    especie: String(b.especie || b.tipo_animal || 'Bovinos'),
    origen_tipo: String(b.origen_tipo || 'COMPRA'),
    extracciones: Array.isArray(b.extracciones) ? b.extracciones : [],
    producciones_habilitadas: Array.isArray(b.producciones_habilitadas)
      ? b.producciones_habilitadas
      : ['PESO_KG'],
    cantidad_inicial: cantInicial,
    cantidad_actual: Number(b.cantidad_actual ?? cantInicial),
    peso_inicial_animal_kg: pesoProm,
    peso_promedio_kg: pesoProm,
    peso_final_kg: Number(b.peso_final_kg || 0),
    costo_compra_total: Number(b.costo_compra_total || 0),
    fecha_inicio: String(b.fecha_inicio || new Date().toISOString().slice(0, 10)),
    estado: 'ACTIVO',
    pendiente_sync: false
  };

  if (lote.origen_tipo !== 'COMPRA' && lote.extracciones.length > 0) {
    for (const ext of lote.extracciones) {
      const origen = db.lotes.find((x) => x.id === ext.lote_origen_id && x.empresa_id === req.empresaId);
      if (origen) {
        const actual = Number(origen.cantidad_actual ?? origen.cantidad_inicial ?? 0);
        origen.cantidad_actual = Math.max(0, actual - Number(ext.cantidad || 0));
      }
    }
  }

  db.lotes = [lote, ...db.lotes.filter((x) => x.id !== id)];
  escribirDb(db);
  res.status(201).json({ lote, id: lote.id });
});

app.delete('/api/lotes/:id', authMiddleware, (req, res) => {
  const db = leerDb();
  db.lotes = db.lotes.filter((l) => !(l.id === req.params.id && l.empresa_id === req.empresaId));
  db.seguimientos = db.seguimientos.filter(
    (s) => !(s.lote_id === req.params.id && s.empresa_id === req.empresaId)
  );
  escribirDb(db);
  res.json({ ok: true });
});

app.get('/api/lotes/seguimientos', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.seguimientos.filter((s) => s.empresa_id === req.empresaId));
});

app.post('/api/lotes/seguimientos', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const id = String(b.id || `seg-${crypto.randomUUID()}`);
  const loteId = b.lote_id ? String(b.lote_id) : null;
  const loteObj = loteId ? db.lotes.find((l) => l.id === loteId) : null;

  const ing = Math.max(0, Number(b.ingresos_animales || 0));
  const mort = Math.max(0, Number(b.mortalidad || 0));
  const val = Number(b.valor_principal || 0);
  const tipo = String(b.tipo_registro || 'PESO_KG').toUpperCase();

  let cantActual = loteObj ? Number(loteObj.cantidad_actual ?? loteObj.cantidad_inicial ?? 0) : 0;
  if (loteObj) {
    cantActual = Math.max(0, cantActual + ing - mort);
    loteObj.cantidad_actual = cantActual;
    if (tipo === 'PESO_KG' && val > 0) {
      loteObj.peso_final_kg = val;
    }
  }

  const seguimiento = {
    id,
    empresa_id: req.empresaId,
    lote_id: loteId,
    lote_codigo: String(b.lote_codigo || loteObj?.codigo || 'GENERAL'),
    lote_nombre: String(b.lote_nombre || loteObj?.nombre || 'Lote General'),
    autor_nombre: String(b.autor_nombre || req.usuario?.nombre || 'Usuario'),
    tipo_registro: tipo,
    valor_principal: val,
    alimento_kg: Number(b.alimento_kg || 0),
    ingresos_animales: ing,
    mortalidad: mort,
    observaciones: String(b.observaciones || ''),
    fecha_registro: String(b.fecha_registro || new Date().toISOString().slice(0, 10)),
    pendiente_sync: false
  };

  db.seguimientos = [seguimiento, ...db.seguimientos.filter((x) => x.id !== id)];
  escribirDb(db);

  res.status(201).json({
    seguimiento,
    cantidad_actual: cantActual,
    peso_final_kg: loteObj?.peso_final_kg ?? 0
  });
});

app.delete('/api/lotes/seguimientos/:id', authMiddleware, (req, res) => {
  const db = leerDb();
  db.seguimientos = db.seguimientos.filter(
    (s) => !(s.id === req.params.id && s.empresa_id === req.empresaId)
  );
  escribirDb(db);
  res.json({ ok: true });
});

app.post('/api/lotes/sync', authMiddleware, (req, res) => {
  const db = leerDb();
  const lotesEntrantes = Array.isArray(req.body.lotes) ? req.body.lotes : [];
  const segEntrantes = Array.isArray(req.body.seguimientos) ? req.body.seguimientos : [];

  for (const l of lotesEntrantes) {
    if (!l?.id) continue;
    const item = { ...l, empresa_id: req.empresaId, pendiente_sync: false };
    db.lotes = [item, ...db.lotes.filter((x) => x.id !== l.id)];
  }
  for (const s of segEntrantes) {
    if (!s?.id) continue;
    const item = { ...s, empresa_id: req.empresaId, pendiente_sync: false };
    db.seguimientos = [item, ...db.seguimientos.filter((x) => x.id !== s.id)];
  }
  escribirDb(db);
  res.json({ ok: true });
});

app.delete('/api/lotes/reset-datos', authMiddleware, (req, res) => {
  const db = leerDb();
  db.lotes = db.lotes.filter((l) => l.empresa_id !== req.empresaId);
  db.seguimientos = db.seguimientos.filter((s) => s.empresa_id !== req.empresaId);
  db.movimientos = db.movimientos.filter((m) => m.empresa_id !== req.empresaId);
  db.derivados = db.derivados.filter((d) => d.empresa_id !== req.empresaId);
  db.inventarioMantenimiento = db.inventarioMantenimiento.filter(
    (m) => m.empresa_id !== req.empresaId
  );
  escribirDb(db);
  res.json({ ok: true });
});

// --- FINANZAS, FACTURAS, PRECIOS, DERIVADOS Y MANTENIMIENTO ---
app.get('/api/finanzas/movimientos', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.movimientos.filter((m) => m.empresa_id === req.empresaId));
});

app.post('/api/finanzas/gastos', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const id = String(b.id || `mov-${crypto.randomUUID()}`);

  let itemsFactura = [];
  if (Array.isArray(b.items_factura)) {
    itemsFactura = b.items_factura;
  } else if (typeof b.items_factura === 'string' && b.items_factura.trim()) {
    try {
      const parsed = JSON.parse(b.items_factura);
      if (Array.isArray(parsed)) itemsFactura = parsed;
    } catch {
      itemsFactura = [];
    }
  }

  const loteId = b.lote_id && String(b.lote_id).trim() ? String(b.lote_id).trim() : null;
  const loteObj = loteId ? db.lotes.find((l) => l.id === loteId) : null;
  const tipo = String(b.tipo || 'COMPRA').toUpperCase();
  const monto = Number(b.monto || 0);
  const fecha = String(b.fecha || new Date().toISOString().slice(0, 10));

  const empresaObj = db.empresas.find((e) => e.id === req.empresaId) || {};
  const docFactura =
    tipo === 'FACTURA'
      ? {
          id,
          numero_factura: String(b.numero_factura || `FV-${id.slice(0, 6).toUpperCase()}`),
          fecha,
          empresa: empresaObj,
          cliente: {
            nombre: String(b.cliente_nombre || b.descripcion || 'Consumidor Final'),
            nit: String(b.cliente_nit || '222222222222'),
            forma_pago: String(b.forma_pago || 'CONTADO'),
            medio_pago: String(b.medio_pago || 'EFECTIVO')
          },
          items: itemsFactura,
          subtotal: monto,
          ivaPct: Number(b.iva_porcentaje || 0),
          ivaMonto: 0,
          total: monto,
          elaborado_por: req.usuario?.nombre || 'Usuario'
        }
      : null;

  const movimiento = {
    id,
    empresa_id: req.empresaId,
    lote_id: loteId,
    lote_codigo: loteObj?.codigo || '',
    lote_nombre: loteObj?.nombre || '',
    tipo,
    categoria: String(b.categoria || tipo),
    producto_tipo: b.producto_tipo ? String(b.producto_tipo).toUpperCase() : null,
    derivado_id: b.derivado_id ? String(b.derivado_id) : null,
    cantidad_producto: Number(b.cantidad_producto || 0),
    descripcion: String(b.descripcion || 'Movimiento financiero'),
    monto,
    fecha,
    items_factura: itemsFactura,
    documento_factura: docFactura,
    autor_nombre: req.usuario?.nombre || 'Usuario',
    pendiente_sync: false
  };

  // Descontar derivados o inventario de mantenimiento si aplica en ventas/facturas
  if (tipo === 'VENTA' || tipo === 'FACTURA') {
    for (const it of itemsFactura) {
      if (it.producto_tipo === 'DERIVADO' && it.derivado_id) {
        db.derivados = db.derivados.map((d) =>
          d.id === it.derivado_id
            ? {
                ...d,
                cantidad_derivada: Math.max(
                  0,
                  Number(d.cantidad_derivada || 0) - Number(it.cantidad || 0)
                )
              }
            : d
        );
      } else if (it.producto_tipo === 'MANTENIMIENTO' && it.mantenimiento_id) {
        db.inventarioMantenimiento = db.inventarioMantenimiento.map((m) =>
          m.id === it.mantenimiento_id
            ? {
                ...m,
                cantidad_disponible: Math.max(
                  0,
                  Number(m.cantidad_disponible || 0) - Number(it.cantidad || 0)
                )
              }
            : m
        );
      }
    }
    if (movimiento.producto_tipo === 'DERIVADO' && movimiento.derivado_id) {
      db.derivados = db.derivados.map((d) =>
        d.id === movimiento.derivado_id
          ? {
              ...d,
              cantidad_derivada: Math.max(
                0,
                Number(d.cantidad_derivada || 0) - Number(movimiento.cantidad_producto || 0)
              )
            }
          : d
      );
    }
  }

  db.movimientos = [movimiento, ...db.movimientos.filter((x) => x.id !== id)];
  escribirDb(db);
  res.status(201).json({ movimiento, id: movimiento.id });
});

app.delete('/api/finanzas/movimientos/:id', authMiddleware, (req, res) => {
  const db = leerDb();
  db.movimientos = db.movimientos.filter(
    (m) => !(m.id === req.params.id && m.empresa_id === req.empresaId)
  );
  escribirDb(db);
  res.json({ ok: true });
});

app.post('/api/finanzas/sync', authMiddleware, (req, res) => {
  const db = leerDb();
  const movs = Array.isArray(req.body.movimientos) ? req.body.movimientos : [];
  for (const m of movs) {
    if (!m?.id) continue;
    const item = { ...m, empresa_id: req.empresaId, pendiente_sync: false };
    db.movimientos = [item, ...db.movimientos.filter((x) => x.id !== m.id)];
  }
  escribirDb(db);
  res.json({ ok: true });
});

app.get('/api/finanzas/precios', authMiddleware, (req, res) => {
  const db = leerDb();
  const mapaEmp = db.preciosPorLote[req.empresaId] || {};
  const por_lote = Object.entries(mapaEmp).map(([lote_id, val]) => ({
    lote_id,
    ...val
  }));
  res.json({ por_lote });
});

app.put('/api/finanzas/precios', authMiddleware, (req, res) => {
  const db = leerDb();
  const loteId = String(req.body.lote_id || '');
  if (!loteId) {
    return res.status(400).json({ error: 'lote_id es obligatorio' });
  }
  if (!db.preciosPorLote[req.empresaId]) {
    db.preciosPorLote[req.empresaId] = {};
  }
  db.preciosPorLote[req.empresaId][loteId] = {
    precio_leche: Math.max(0, Number(req.body.precio_leche || 0)),
    precio_huevo: Math.max(0, Number(req.body.precio_huevo || 0)),
    precio_carne_kg: Math.max(0, Number(req.body.precio_carne_kg || 0))
  };
  escribirDb(db);

  const por_lote = Object.entries(db.preciosPorLote[req.empresaId]).map(([idL, val]) => ({
    lote_id: idL,
    ...val
  }));
  res.json({ por_lote });
});

app.get('/api/finanzas/derivados', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.derivados.filter((d) => d.empresa_id === req.empresaId));
});

app.post('/api/finanzas/derivados', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const item = {
    id: String(b.id || `der-${crypto.randomUUID()}`),
    empresa_id: req.empresaId,
    lote_origen_id: b.lote_origen_id || null,
    lote_codigo: b.lote_codigo || '',
    lote_nombre: b.lote_nombre || '',
    insumo_base: b.insumo_base || 'LECHE',
    cantidad_insumo: Number(b.cantidad_insumo || 0),
    nombre_derivado: String(b.nombre_derivado || '').trim(),
    cantidad_derivada: Math.max(0, Number(b.cantidad_derivada || 0)),
    unidad: String(b.unidad || 'kg'),
    precio_unitario: Math.max(0, Number(b.precio_unitario || 0)),
    fecha: String(b.fecha || new Date().toISOString().slice(0, 10))
  };
  db.derivados = [item, ...db.derivados.filter((x) => x.id !== item.id)];
  escribirDb(db);
  res.status(201).json({ derivado: item, id: item.id });
});

app.get('/api/finanzas/inventario-mantenimiento', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.inventarioMantenimiento.filter((m) => m.empresa_id === req.empresaId));
});

app.post('/api/finanzas/inventario-mantenimiento', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const nombre = String(b.nombre_insumo || '').trim();
  const unidad = String(b.unidad || 'und');
  const cant = Math.max(0.01, Number(b.cantidad || b.cantidad_disponible || 0));
  const costo = Math.max(0, Number(b.costo_unitario || 0));

  const existente = db.inventarioMantenimiento.find(
    (x) =>
      x.empresa_id === req.empresaId &&
      String(x.nombre_insumo).toLowerCase() === nombre.toLowerCase() &&
      String(x.unidad).toLowerCase() === unidad.toLowerCase()
  );

  if (existente) {
    existente.cantidad_disponible = Number(existente.cantidad_disponible || 0) + cant;
    if (costo > 0) existente.costo_unitario = costo;
    existente.fecha_actualizacion = String(b.fecha || new Date().toISOString().slice(0, 10));
    escribirDb(db);
    return res.status(200).json({ insumo: existente, id: existente.id });
  }

  const item = {
    id: String(b.id || `mant-${crypto.randomUUID()}`),
    empresa_id: req.empresaId,
    nombre_insumo: nombre,
    categoria: String(b.categoria || 'MANTENIMIENTO'),
    unidad,
    cantidad_disponible: cant,
    costo_unitario: costo,
    fecha_actualizacion: String(b.fecha || new Date().toISOString().slice(0, 10))
  };
  db.inventarioMantenimiento = [item, ...db.inventarioMantenimiento];
  escribirDb(db);
  res.status(201).json({ insumo: item, id: item.id });
});

app.get('/api/finanzas/cuentas-temporales', authMiddleware, (req, res) => {
  const db = leerDb();
  res.json(db.cuentasTemporales.filter((c) => c.empresa_id === req.empresaId));
});

app.post('/api/finanzas/cuentas-temporales', authMiddleware, (req, res) => {
  const db = leerDb();
  const b = req.body || {};
  const durTipo = String(b.duracion_tipo || 'DIAS').toUpperCase();
  const durCant = Math.max(1, Number(b.duracion_cantidad || 1));
  const dias = durTipo === 'MESES' ? durCant * 30 : durCant;

  const cuenta = {
    id: `temp-${crypto.randomUUID()}`,
    empresa_id: req.empresaId,
    nombre: String(b.nombre || '').trim(),
    email: String(b.email || '').trim().toLowerCase(),
    rol: String(b.rol || 'OPERARIO').toUpperCase(),
    duracion_tipo: durTipo,
    duracion_cantidad: durCant,
    vence_en: new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString(),
    activa: true
  };
  db.cuentasTemporales = [cuenta, ...db.cuentasTemporales];
  escribirDb(db);
  res.status(201).json(cuenta);
});

app.delete('/api/finanzas/cuentas-temporales/:id', authMiddleware, (req, res) => {
  const db = leerDb();
  db.cuentasTemporales = db.cuentasTemporales.filter(
    (c) => !(c.id === req.params.id && c.empresa_id === req.empresaId)
  );
  escribirDb(db);
  res.json({ ok: true });
});

app.delete('/api/finanzas/empresa-completa', authMiddleware, (req, res) => {
  const db = leerDb();
  const empId = req.empresaId;
  db.empresas = db.empresas.filter((e) => e.id !== empId);
  db.usuarios = db.usuarios.filter((u) => u.empresa_id !== empId);
  db.lotes = db.lotes.filter((l) => l.empresa_id !== empId);
  db.seguimientos = db.seguimientos.filter((s) => s.empresa_id !== empId);
  db.movimientos = db.movimientos.filter((m) => m.empresa_id !== empId);
  db.derivados = db.derivados.filter((d) => d.empresa_id !== empId);
  db.inventarioMantenimiento = db.inventarioMantenimiento.filter((m) => m.empresa_id !== empId);
  db.cuentasTemporales = db.cuentasTemporales.filter((c) => c.empresa_id !== empId);
  delete db.preciosPorLote[empId];
  escribirDb(db);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Servidor AgroControl activo en http://localhost:${PORT}`);
});
