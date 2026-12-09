import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import db from './utils/offlineDb';
import { exportarReporteContableExcel } from './utils/exportExcel';
import LoginView from './components/LoginView';
import CrearTrabajadorModal from './components/CrearTrabajadorModal';

const RAW_API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const API_URL = RAW_API_URL.replace(/\/+$/, '');

const PRODUCCIONES_POR_ANIMAL = {
  Bovinos: [
    { value: 'LECHE_LITROS', label: 'Leche (Litros)' },
    { value: 'PESO_KG', label: 'Carne / Peso (Kg)' }
  ],
  Gallinas: [
    { value: 'HUEVOS', label: 'Huevos (Unidades)' },
    { value: 'PESO_KG', label: 'Carne / Peso (Kg)' }
  ],
  Porcinos: [{ value: 'PESO_KG', label: 'Carne / Peso (Kg)' }],
  Ovinos_Caprinos: [
    { value: 'LECHE_LITROS', label: 'Leche (Litros)' },
    { value: 'PESO_KG', label: 'Carne / Peso (Kg)' }
  ]
};

function leerSeguro(clave) {
  try {
    return localStorage.getItem(clave) || '';
  } catch {
    return '';
  }
}

function guardarSeguro(clave, valor) {
  try {
    localStorage.setItem(clave, valor);
  } catch {
    // Ignora restricciones del navegador
  }
}

function borrarSeguro(clave) {
  try {
    localStorage.removeItem(clave);
  } catch {
    // Ignora restricciones del navegador
  }
}

function extraerEmpresaDesdeCuenta(u = {}) {
  const empObj = u.empresa && typeof u.empresa === 'object' ? u.empresa : {};
  return {
    razon_social:
      u.razon_social ||
      u.nombre_empresa ||
      u.empresa_nombre ||
      empObj.razon_social ||
      empObj.nombre ||
      u.nombre ||
      'AGROPECUARIA EL CAMPO S.A.S.',
    nit: u.nit || u.nit_empresa || u.documento || empObj.nit || '900.123.456-7',
    direccion:
      u.direccion ||
      u.direccion_empresa ||
      empObj.direccion ||
      'Vereda La Clara, Km 4, Córdoba, Colombia',
    telefono: u.telefono || u.celular || empObj.telefono || '300 000 0000',
    correo: u.email || empObj.email || '',
    resolucion_dian:
      u.resolucion_dian ||
      empObj.resolucion_dian ||
      'Resolución DIAN No. 18764000000001 • Rango 1 al 10000',
    regimen_iva:
      u.regimen_iva || empObj.regimen_iva || 'Responsable de IVA - Régimen Ordinario'
  };
}

function analizarFacturaLocal(textoEntrada = '', nombreArchivo = '') {
  const combinado = `${nombreArchivo} ${textoEntrada}`.trim();
  const lower = combinado.toLowerCase();

  let tipoGasto = 'MANTENIMIENTO';
  if (lower.includes('concentrado') || lower.includes('alimento') || lower.includes('maiz')) {
    tipoGasto = 'ALIMENTO';
  } else if (lower.includes('vacuna') || lower.includes('medic') || lower.includes('sanidad')) {
    tipoGasto = 'SANIDAD';
  } else if (lower.includes('lote') || lower.includes('ganado') || lower.includes('gallina')) {
    tipoGasto = 'COMPRA_LOTE';
  }

  const montos = [];
  const regexTotal = /(?:total|valor\s*a\s*pagar|neto|importe|monto)[^\d$]*\$?\s*([\d.,]+)/gi;
  let m;
  while ((m = regexTotal.exec(combinado)) !== null) {
    const val = Number(String(m[1]).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (Number.isFinite(val) && val > 0) montos.push(val);
  }
  if (montos.length === 0) {
    const regexNum = /\$?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/g;
    let n;
    while ((n = regexNum.exec(combinado)) !== null) {
      const val = Number(String(n[1]).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
      if (Number.isFinite(val) && val >= 100) montos.push(val);
    }
  }

  return {
    monto_detectado: montos.length > 0 ? Math.max(...montos) : 0,
    tipo_gasto: tipoGasto
  };
}

function GraficaLote({ registros = [], ventas = [] }) {
  const puntos = useMemo(() => {
    const porFecha = new Map();

    const asegurarDia = (fechaRaw) => {
      const fechaKey = String(fechaRaw || '').slice(0, 10) || 'Sin fecha';
      if (!porFecha.has(fechaKey)) {
        porFecha.set(fechaKey, {
          fecha: fechaKey,
          label: fechaKey.length >= 10 ? fechaKey.slice(5) : fechaKey,
          carne: 0,
          producido: 0,
          vendido: 0
        });
      }
      return porFecha.get(fechaKey);
    };

    for (const r of registros) {
      const tipo = String(r.tipo_registro || '').toUpperCase();
      if (tipo === 'SANIDAD' || tipo === 'DERIVADO' || tipo.startsWith('VENTA_')) {
        continue;
      }
      const dia = asegurarDia(r.fecha_registro);
      const valor = Number(r.valor_principal || 0);
      if (tipo === 'PESO_KG' || tipo === 'CARNE_KG' || tipo === 'CARNE') {
        dia.carne += valor;
      } else {
        dia.producido += valor;
      }
    }

    for (const v of ventas) {
      if (!['VENTA', 'FACTURA'].includes(String(v.tipo || '').toUpperCase())) continue;
      const dia = asegurarDia(v.fecha);
      const cantVendida =
        Number(v.cantidad_producto || 0) > 0
          ? Number(v.cantidad_producto || 0)
          : Number(v.monto || 0);
      dia.vendido += cantVendida;
    }

    return [...porFecha.values()]
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .slice(-10);
  }, [registros, ventas]);

  if (puntos.length === 0) {
    return (
      <p className="text-sm text-slate-500 py-8 text-center">
        Aún no hay registros de producción o ventas para graficar en este lote.
      </p>
    );
  }

  const maxVal = Math.max(
    ...puntos.map((p) => Math.max(p.carne, p.producido, p.vendido)),
    1
  );
  const width = 480;
  const height = 190;
  const padX = 36;
  const padY = 26;

  const coords = puntos.map((p, i) => {
    const x =
      puntos.length === 1
        ? width / 2
        : padX + (i / (puntos.length - 1)) * (width - padX * 2);
    const yCarne = height - padY - (p.carne / maxVal) * (height - padY * 2);
    const yProd = height - padY - (p.producido / maxVal) * (height - padY * 2);
    const yVend = height - padY - (p.vendido / maxVal) * (height - padY * 2);
    return { ...p, x, yCarne, yProd, yVend };
  });

  const polylineCarne = coords.map((c) => `${c.x},${c.yCarne}`).join(' ');
  const polylineProd = coords.map((c) => `${c.x},${c.yProd}`).join(' ');
  const polylineVend = coords.map((c) => `${c.x},${c.yVend}`).join(' ');

  return (
    <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">
          Carne vs. Producción vs. Vendido por Día
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
            Carne (Kg)
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
            Leche / Huevos
          </span>
          <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />
            Vendido / Facturado
          </span>
          <span>Máx: {maxVal}</span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 overflow-visible">
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="#cbd5e1"
          strokeWidth="1"
        />
        <polyline fill="none" stroke="#d97706" strokeWidth="2.5" points={polylineCarne} />
        <polyline fill="none" stroke="#059669" strokeWidth="2.5" points={polylineProd} />
        <polyline fill="none" stroke="#2563eb" strokeWidth="2.5" points={polylineVend} />
        {coords.map((c) => (
          <g key={c.fecha}>
            <circle cx={c.x} cy={c.yCarne} r="4" fill="#d97706" />
            <circle cx={c.x} cy={c.yProd} r="4" fill="#059669" />
            <circle cx={c.x} cy={c.yVend} r="4" fill="#2563eb" />
            <text x={c.x} y={height - 5} textAnchor="middle" fontSize="10" fill="#475569">
              {c.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(() => leerSeguro('agro_token'));
  const [usuario, setUsuario] = useState(() => {
    try {
      const saved = leerSeguro('agro_usuario');
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  });

  const [datosEmpresa, setDatosEmpresa] = useState(() => {
    try {
      const saved = JSON.parse(leerSeguro('agro_datos_empresa') || 'null');
      if (saved && typeof saved === 'object') return saved;
      const uSaved = JSON.parse(leerSeguro('agro_usuario') || '{}');
      return extraerEmpresaDesdeCuenta(uSaved);
    } catch {
      return extraerEmpresaDesdeCuenta({});
    }
  });

  const [online, setOnline] = useState(() => navigator.onLine);
  const [vistaActiva, setVistaActiva] = useState('control_lotes');
  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false);
  const [soloSimbolosNav, setSoloSimbolosNav] = useState(false);
  const [loteFiltroReporteId, setLoteFiltroReporteId] = useState('TODOS');
  const [loteSeleccionadoId, setLoteSeleccionadoId] = useState(null);
  const [facturaVisible, setFacturaVisible] = useState(null);
  const [mostrarModalTrabajador, setMostrarModalTrabajador] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [mensajeEstado, setMensajeEstado] = useState('');
  const [errorFatal, setErrorFatal] = useState('');

  const [lotes, setLotes] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [seguimientos, setSeguimientos] = useState([]);

  const [personalCuentas, setPersonalCuentas] = useState(() => {
    try {
      const p = JSON.parse(leerSeguro('agro_personal_cuentas') || '[]');
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  });

  const [derivados, setDerivados] = useState(() => {
    try {
      const d = JSON.parse(leerSeguro('agro_derivados') || '[]');
      return Array.isArray(d) ? d : [];
    } catch {
      return [];
    }
  });

  const [inventarioMantenimiento, setInventarioMantenimiento] = useState(() => {
    try {
      const m = JSON.parse(leerSeguro('agro_inv_mantenimiento') || '[]');
      return Array.isArray(m) ? m : [];
    } catch {
      return [];
    }
  });

  const [cuentasTemporales, setCuentasTemporales] = useState(() => {
    try {
      const c = JSON.parse(leerSeguro('agro_cuentas_temporales') || '[]');
      return Array.isArray(c) ? c : [];
    } catch {
      return [];
    }
  });

  const [preciosPorLote, setPreciosPorLote] = useState(() => {
    try {
      const p = JSON.parse(leerSeguro('agro_precios_por_lote') || '{}');
      return p && typeof p === 'object' ? p : {};
    } catch {
      return {};
    }
  });

  const [lotePrecioId, setLotePrecioId] = useState('');
  const [formPrecioLote, setFormPrecioLote] = useState({
    precio_leche: 0,
    precio_huevo: 0,
    precio_carne_kg: 0
  });

  const rolUsuario = String(usuario?.rol || 'OPERARIO').toUpperCase();
  const esAdmin = rolUsuario === 'ADMIN';
  const esTecnico = rolUsuario === 'TECNICO';
  const esOperario = rolUsuario === 'OPERARIO';

  const [nuevoLote, setNuevoLote] = useState({
    codigo: '',
    nombre: '',
    tipo_animal: 'Gallinas',
    cantidad_inicial: '',
    origen_tipo: 'COMPRA',
    costo_compra_total: '',
    extracciones: [{ lote_origen_id: '', cantidad: '' }],
    peso_promedio_kg: '',
    producciones: ['HUEVOS', 'PESO_KG'],
    fecha_inicio: new Date().toISOString().slice(0, 10)
  });

  const [nuevoMantenimiento, setNuevoMantenimiento] = useState({
    nombre_insumo: '',
    categoria: 'MANTENIMIENTO',
    unidad: 'und',
    cantidad: '',
    costo_unitario: '',
    fecha: new Date().toISOString().slice(0, 10)
  });

  const [nuevaCuentaTemp, setNuevaCuentaTemp] = useState({
    nombre: '',
    email: '',
    rol: 'OPERARIO',
    duracion_tipo: 'DIAS',
    duracion_cantidad: '15'
  });

  const [nuevoSeg, setNuevoSeg] = useState({
    lote_id: '',
    tipo_registro: 'HUEVOS',
    valor_principal: '',
    alimento_kg: '',
    ingresos_animales: '0',
    mortalidad: '0',
    observaciones: '',
    fecha_registro: new Date().toISOString().slice(0, 10)
  });

  const [ventaProducto, setVentaProducto] = useState({
    lote_id: '',
    producto_tipo: 'HUEVO',
    derivado_id: '',
    cantidad_producto: '',
    cantidad_animales: '1',
    peso_final_kg: '',
    descripcion: '',
    fecha: new Date().toISOString().slice(0, 10)
  });

  const [facturaVenta, setFacturaVenta] = useState({
    numero_factura: 'FV-0001',
    lote_id: '',
    cliente_nombre: '',
    cliente_nit: '',
    cliente_o_desc: '',
    forma_pago: 'CONTADO',
    medio_pago: 'EFECTIVO',
    iva_porcentaje: '0',
    items_factura: [
      {
        origen_key: '',
        producto: '',
        producto_tipo: '',
        lote_id: '',
        derivado_id: '',
        mantenimiento_id: '',
        disponible_ref: null,
        cantidad: '1',
        precio_unitario: ''
      }
    ],
    monto: '',
    fecha: new Date().toISOString().slice(0, 10),
    archivo: null
  });

  const [nuevoMov, setNuevoMov] = useState({
    lote_id: '',
    tipo: 'COMPRA',
    categoria: 'MANTENIMIENTO',
    descripcion: '',
    texto_factura_ocr: '',
    productos_detectados: [],
    items_factura: [{ producto: '', cantidad: '1', precio_unitario: '' }],
    cantidad_animales: '0',
    peso_final_kg: '',
    monto: '',
    fecha: new Date().toISOString().slice(0, 10),
    archivo: null
  });

  const [nuevoDerivado, setNuevoDerivado] = useState({
    lote_origen_id: '',
    insumo_base: 'LECHE',
    cantidad_insumo: '',
    nombre_derivado: '',
    cantidad_derivada: '',
    unidad: 'kg',
    precio_unitario: '',
    fecha: new Date().toISOString().slice(0, 10)
  });

  useEffect(() => {
    const onWindowError = (event) => {
      if (event?.message) {
        setErrorFatal(`Fallo detectado: ${event.message}`);
      }
    };
    const onUnhandledRejection = (event) => {
      const razon = event?.reason?.message || String(event?.reason || '');
      if (razon) {
        setMensajeEstado(`Aviso de red/proceso: ${razon}`);
      }
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  const handleCambiarTipoAnimal = (tipoAnimal) => {
    const opciones = PRODUCCIONES_POR_ANIMAL[tipoAnimal] || PRODUCCIONES_POR_ANIMAL.Bovinos;
    setNuevoLote((prev) => ({
      ...prev,
      tipo_animal: tipoAnimal,
      producciones: opciones.map((o) => o.value)
    }));
  };

  const toggleProduccionLote = (prodKey) => {
    setNuevoLote((prev) => {
      const existe = prev.producciones.includes(prodKey);
      const sig = existe
        ? prev.producciones.filter((p) => p !== prodKey)
        : [...prev.producciones, prodKey];
      return {
        ...prev,
        producciones: sig.length > 0 ? sig : [prodKey]
      };
    });
  };

  const obtenerControlesDisponiblesLote = useCallback(
    (loteObj) => {
      if (esTecnico) {
        return [{ value: 'SANIDAD', label: 'Sanidad / Medicamento' }];
      }
      const lista =
        Array.isArray(loteObj?.producciones_habilitadas) &&
        loteObj.producciones_habilitadas.length > 0
          ? loteObj.producciones_habilitadas
          : ['PESO_KG', 'LECHE_LITROS', 'HUEVOS'];

      const mapaLabels = {
        PESO_KG: 'Carne / Peso Producido (Kg)',
        LECHE_LITROS: 'Leche (Litros)',
        HUEVOS: 'Producción de Huevos'
      };

      const controles = lista.map((k) => ({
        value: String(k).toUpperCase(),
        label: mapaLabels[String(k).toUpperCase()] || k
      }));

      if (esAdmin) {
        controles.push({ value: 'SANIDAD', label: 'Sanidad / Medicamento' });
      }
      return controles;
    },
    [esTecnico, esAdmin]
  );

  useEffect(() => {
    const loteRef = lotes.find((l) => l.id === (nuevoSeg.lote_id || lotes[0]?.id));
    const controles = obtenerControlesDisponiblesLote(loteRef);
    if (controles.length > 0 && !controles.some((c) => c.value === nuevoSeg.tipo_registro)) {
      setNuevoSeg((prev) => ({ ...prev, tipo_registro: controles[0].value }));
    }
  }, [lotes, nuevoSeg.lote_id, nuevoSeg.tipo_registro, obtenerControlesDisponiblesLote]);

  useEffect(() => {
    if (lotes.length > 0 && !lotePrecioId) {
      setLotePrecioId(lotes[0].id);
    }
  }, [lotes, lotePrecioId]);

  useEffect(() => {
    if (derivados.length > 0 && !ventaProducto.derivado_id) {
      setVentaProducto((prev) => ({ ...prev, derivado_id: derivados[0].id }));
    }
  }, [derivados, ventaProducto.derivado_id]);

  useEffect(() => {
    if (!lotePrecioId) return;
    const actual = preciosPorLote[lotePrecioId] || {
      precio_leche: 0,
      precio_huevo: 0,
      precio_carne_kg: 0
    };
    setFormPrecioLote({
      precio_leche: Number(actual.precio_leche || 0),
      precio_huevo: Number(actual.precio_huevo || 0),
      precio_carne_kg: Number(actual.precio_carne_kg || 0)
    });
  }, [lotePrecioId, preciosPorLote]);

  const obtenerPreciosDeLote = useCallback(
    (loteId) => {
      if (!loteId) return { precio_leche: 0, precio_huevo: 0, precio_carne_kg: 0 };
      const p = preciosPorLote[loteId];
      if (!p) return { precio_leche: 0, precio_huevo: 0, precio_carne_kg: 0 };
      return {
        precio_leche: Number(p.precio_leche || 0),
        precio_huevo: Number(p.precio_huevo || 0),
        precio_carne_kg: Number(p.precio_carne_kg || 0)
      };
    },
    [preciosPorLote]
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const cerrarSesion = useCallback(() => {
    borrarSeguro('agro_token');
    borrarSeguro('agro_usuario');
    setToken('');
    setUsuario(null);
    setLotes([]);
    setMovimientos([]);
    setSeguimientos([]);
    setLoteSeleccionadoId(null);
    setFacturaVisible(null);
    setMensajeEstado('');
    setErrorFatal('');
  }, []);

  const cargarDatosLocales = useCallback(async () => {
    try {
      const [lotesLocal, movLocal, segLocal] = await Promise.all([
        db.lotes ? db.lotes.toArray() : [],
        db.gastos ? db.gastos.toArray() : [],
        db.seguimientos ? db.seguimientos.toArray() : []
      ]);
      setLotes(Array.isArray(lotesLocal) ? lotesLocal : []);
      setMovimientos(Array.isArray(movLocal) ? movLocal : []);
      setSeguimientos(Array.isArray(segLocal) ? segLocal : []);
    } catch {
      // Ignora si IndexedDB no está disponible
    }
  }, []);

  const cargarTrabajadoresServidor = useCallback(
    async (headers) => {
      const rutasCandidatas = [
        '/api/auth/trabajadores',
        '/api/usuarios',
        '/api/personal',
        '/api/finanzas/usuarios'
      ];

      for (const ruta of rutasCandidatas) {
        try {
          const res = await fetch(`${API_URL}${ruta}`, { headers });
          if (!res.ok) continue;
          const data = await res.json().catch(() => null);
          const listaRaw = Array.isArray(data)
            ? data
            : Array.isArray(data?.usuarios)
              ? data.usuarios
              : Array.isArray(data?.trabajadores)
                ? data.trabajadores
                : Array.isArray(data?.personal)
                  ? data.personal
                  : [];

          if (listaRaw.length > 0) {
            const normalizados = listaRaw
              .filter((u) => u && (u.email || u.nombre))
              .map((u) => ({
                id: u.id || u._id || uuidv4(),
                nombre: u.nombre || u.name || u.email,
                email: u.email || '',
                rol: String(u.rol || u.role || 'OPERARIO').toUpperCase()
              }));

            setPersonalCuentas((prev) => {
              const mapa = new Map();
              for (const item of [...normalizados, ...prev]) {
                const clave = item.email ? item.email.toLowerCase() : item.id;
                if (!mapa.has(clave)) mapa.set(clave, item);
              }
              const combinados = [...mapa.values()];
              guardarSeguro('agro_personal_cuentas', JSON.stringify(combinados));
              return combinados;
            });
            return;
          }
        } catch {
          // Prueba siguiente ruta
        }
      }
    },
    []
  );

  const cargarDatosServidor = useCallback(async () => {
    if (!token || !navigator.onLine) return;
    const headers = { Authorization: `Bearer ${token}` };

    try {
      const [resLotes, resSeg, resPrecios, resMov, resDerivados, resMant, resTemps] =
        await Promise.all([
          fetch(`${API_URL}/api/lotes`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/lotes/seguimientos`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/finanzas/precios`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/finanzas/movimientos`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/finanzas/derivados`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/finanzas/inventario-mantenimiento`, { headers }).catch(() => null),
          fetch(`${API_URL}/api/finanzas/cuentas-temporales`, { headers }).catch(() => null)
        ]);

      await cargarTrabajadoresServidor(headers);

      if (resLotes?.ok) {
        const dataLotes = await resLotes.json().catch(() => []);
        if (Array.isArray(dataLotes)) {
          setLotes(dataLotes);
          if (db.lotes) {
            await db.lotes.clear();
            await db.lotes.bulkPut(dataLotes);
          }
        }
      }

      if (resSeg?.ok) {
        const dataSeg = await resSeg.json().catch(() => []);
        if (Array.isArray(dataSeg)) {
          setSeguimientos((prev) => {
            const localesPendientes = prev.filter((p) => p.pendiente_sync);
            const idsServidor = new Set(dataSeg.map((d) => d.id));
            const combinados = [
              ...localesPendientes.filter((p) => !idsServidor.has(p.id)),
              ...dataSeg
            ];
            if (db.seguimientos) {
              db.seguimientos.clear().then(() => db.seguimientos.bulkPut(combinados));
            }
            return combinados;
          });
        }
      }

      if (resPrecios?.ok) {
        const dataPrecios = await resPrecios.json().catch(() => null);
        if (dataPrecios && Array.isArray(dataPrecios.por_lote)) {
          const mapa = {};
          for (const item of dataPrecios.por_lote) {
            if (!item?.lote_id) continue;
            mapa[item.lote_id] = {
              precio_leche: Number(item.precio_leche || 0),
              precio_huevo: Number(item.precio_huevo || 0),
              precio_carne_kg: Number(item.precio_carne_kg || 0)
            };
          }
          setPreciosPorLote(mapa);
          guardarSeguro('agro_precios_por_lote', JSON.stringify(mapa));
        }
      }

      if (resMov?.ok) {
        const dataMov = await resMov.json().catch(() => []);
        if (Array.isArray(dataMov)) {
          setMovimientos((prev) => {
            const localesPendientes = prev.filter((p) => p.pendiente_sync);
            const idsServidor = new Set(dataMov.map((d) => d.id));
            const combinados = [
              ...localesPendientes.filter((p) => !idsServidor.has(p.id)),
              ...dataMov
            ];
            if (db.gastos) {
              db.gastos.clear().then(() => db.gastos.bulkPut(combinados));
            }
            return combinados;
          });
        }
      }

      if (resDerivados?.ok) {
        const dataDer = await resDerivados.json().catch(() => []);
        if (Array.isArray(dataDer)) {
          setDerivados(dataDer);
          guardarSeguro('agro_derivados', JSON.stringify(dataDer));
        }
      }

      if (resMant?.ok) {
        const dataMant = await resMant.json().catch(() => []);
        if (Array.isArray(dataMant)) {
          setInventarioMantenimiento(dataMant);
          guardarSeguro('agro_inv_mantenimiento', JSON.stringify(dataMant));
        }
      }

      if (resTemps?.ok) {
        const dataTemps = await resTemps.json().catch(() => []);
        if (Array.isArray(dataTemps)) {
          setCuentasTemporales(dataTemps);
          guardarSeguro('agro_cuentas_temporales', JSON.stringify(dataTemps));
        }
      }
    } catch (err) {
      setMensajeEstado(err?.message || 'Sin conexión con el servidor; mostrando datos locales.');
    }
  }, [token, cargarTrabajadoresServidor]);

  useEffect(() => {
    if (!usuario) return;
    cargarDatosLocales();
    cargarDatosServidor();
  }, [usuario, cargarDatosLocales, cargarDatosServidor]);

  const handleLoginSuccess = (data) => {
    try {
      const u = data?.usuario || data?.user || null;
      if (!u) return;

      const usuarioSeguro = {
        id: u.id || '',
        empresa_id: u.empresa_id || u.empresaId || '',
        nombre: u.nombre || u.name || u.email || 'Usuario',
        email: u.email || '',
        rol: String(u.rol || u.role || 'ADMIN').toUpperCase()
      };

      const nuevoToken = data?.token || data?.accessToken || data?.jwt || '';
      if (nuevoToken) {
        guardarSeguro('agro_token', nuevoToken);
        setToken(nuevoToken);
      }
      guardarSeguro('agro_usuario', JSON.stringify(usuarioSeguro));
      setUsuario(usuarioSeguro);

      const empDesdeCuenta = extraerEmpresaDesdeCuenta({ ...u, ...data });
      setDatosEmpresa((prev) => {
        const combinada = {
          ...prev,
          razon_social: empDesdeCuenta.razon_social || prev.razon_social,
          nit: empDesdeCuenta.nit || prev.nit,
          direccion: empDesdeCuenta.direccion || prev.direccion,
          telefono: empDesdeCuenta.telefono || prev.telefono,
          correo: empDesdeCuenta.correo || prev.correo,
          resolucion_dian: empDesdeCuenta.resolucion_dian || prev.resolucion_dian,
          regimen_iva: empDesdeCuenta.regimen_iva || prev.regimen_iva
        };
        guardarSeguro('agro_datos_empresa', JSON.stringify(combinada));
        return combinada;
      });

      setErrorFatal('');
      setMensajeEstado(`Bienvenido, ${usuarioSeguro.nombre} (${usuarioSeguro.rol})`);
    } catch (err) {
      setErrorFatal(err?.message || 'Error al iniciar sesión');
    }
  };

  const handleGuardarConfigEmpresa = (e) => {
    e.preventDefault();
    if (!esAdmin) return;
    guardarSeguro('agro_datos_empresa', JSON.stringify(datosEmpresa));
    setMensajeEstado('Información legal de la empresa guardada para las facturas.');
  };

  const handleAgregarMantenimiento = async (e) => {
    e.preventDefault();
    const nombreInsumo = nuevoMantenimiento.nombre_insumo.trim();
    const cant = Math.max(0.01, Number(nuevoMantenimiento.cantidad || 0));
    const costo = Math.max(0, Number(nuevoMantenimiento.costo_unitario || 0));

    if (!nombreInsumo) {
      setMensajeEstado('Indica el nombre del insumo de mantenimiento.');
      return;
    }

    const itemLocal = {
      id: uuidv4(),
      nombre_insumo: nombreInsumo,
      categoria: nuevoMantenimiento.categoria,
      unidad: nuevoMantenimiento.unidad,
      cantidad_disponible: cant,
      costo_unitario: costo,
      fecha_actualizacion: nuevoMantenimiento.fecha
    };

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/finanzas/inventario-mantenimiento`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ ...nuevoMantenimiento, id: itemLocal.id })
        });
        if (res.ok) {
          await cargarDatosServidor();
          setNuevoMantenimiento((prev) => ({
            ...prev,
            nombre_insumo: '',
            cantidad: '',
            costo_unitario: ''
          }));
          setMensajeEstado(`Insumo "${nombreInsumo}" agregado al inventario de mantenimiento.`);
          return;
        }
      }

      const idx = inventarioMantenimiento.findIndex(
        (x) =>
          String(x.nombre_insumo).toLowerCase() === nombreInsumo.toLowerCase() &&
          String(x.unidad).toLowerCase() === nuevoMantenimiento.unidad.toLowerCase()
      );
      let listaNueva;
      if (idx >= 0) {
        listaNueva = inventarioMantenimiento.map((x, i) =>
          i === idx
            ? {
                ...x,
                cantidad_disponible: Number(x.cantidad_disponible || 0) + cant,
                costo_unitario: costo > 0 ? costo : Number(x.costo_unitario || 0),
                fecha_actualizacion: nuevoMantenimiento.fecha
              }
            : x
        );
      } else {
        listaNueva = [itemLocal, ...inventarioMantenimiento];
      }
      setInventarioMantenimiento(listaNueva);
      guardarSeguro('agro_inv_mantenimiento', JSON.stringify(listaNueva));
      setNuevoMantenimiento((prev) => ({
        ...prev,
        nombre_insumo: '',
        cantidad: '',
        costo_unitario: ''
      }));
      setMensajeEstado(`Insumo "${nombreInsumo}" agregado al inventario de mantenimiento.`);
    } catch (err) {
      setMensajeEstado(err.message || 'Error al guardar insumo de mantenimiento');
    }
  };

  const handleConsumirMantenimiento = async (item, cantConsumir) => {
    const cant = Math.max(0, Number(cantConsumir || 0));
    const disp = Number(item.cantidad_disponible || 0);
    if (cant <= 0 || cant > disp) {
      setMensajeEstado(`Cantidad inválida o superior al disponible (${disp} ${item.unidad}).`);
      return;
    }

    const actualizada = inventarioMantenimiento.map((x) =>
      x.id === item.id
        ? {
            ...x,
            cantidad_disponible: Math.max(0, Number(x.cantidad_disponible || 0) - cant),
            fecha_actualizacion: new Date().toISOString().slice(0, 10)
          }
        : x
    );
    setInventarioMantenimiento(actualizada);
    guardarSeguro('agro_inv_mantenimiento', JSON.stringify(actualizada));
    setMensajeEstado(`Se descontaron ${cant} ${item.unidad} de ${item.nombre_insumo}.`);
  };

  const handleCrearCuentaTemporal = async (e) => {
    e.preventDefault();
    if (!esAdmin) return;

    const diasCalculados =
      nuevaCuentaTemp.duracion_tipo === 'MESES'
        ? Math.max(1, Number(nuevaCuentaTemp.duracion_cantidad || 1)) * 30
        : Math.max(1, Number(nuevaCuentaTemp.duracion_cantidad || 1));

    const venceFecha = new Date(Date.now() + diasCalculados * 24 * 60 * 60 * 1000).toISOString();

    const cuentaLocal = {
      id: uuidv4(),
      nombre: nuevaCuentaTemp.nombre.trim(),
      email: nuevaCuentaTemp.email.trim().toLowerCase(),
      rol: nuevaCuentaTemp.rol,
      duracion_tipo: nuevaCuentaTemp.duracion_tipo,
      duracion_cantidad: Math.max(1, Number(nuevaCuentaTemp.duracion_cantidad || 1)),
      vence_en: venceFecha,
      activa: true
    };

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/finanzas/cuentas-temporales`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(nuevaCuentaTemp)
        });
        if (res.ok) {
          const creada = await res.json().catch(() => cuentaLocal);
          const listaActualizada = [creada, ...cuentasTemporales];
          setCuentasTemporales(listaActualizada);
          guardarSeguro('agro_cuentas_temporales', JSON.stringify(listaActualizada));
          setNuevaCuentaTemp({
            nombre: '',
            email: '',
            rol: 'OPERARIO',
            duracion_tipo: 'DIAS',
            duracion_cantidad: '15'
          });
          setMensajeEstado(`Cuenta temporal creada para ${creada.nombre}.`);
          return;
        }
      }

      const listaFallback = [cuentaLocal, ...cuentasTemporales];
      setCuentasTemporales(listaFallback);
      guardarSeguro('agro_cuentas_temporales', JSON.stringify(listaFallback));
      setNuevaCuentaTemp({
        nombre: '',
        email: '',
        rol: 'OPERARIO',
        duracion_tipo: 'DIAS',
        duracion_cantidad: '15'
      });
      setMensajeEstado(`Cuenta temporal registrada para ${cuentaLocal.nombre}.`);
    } catch (err) {
      setMensajeEstado(err.message || 'No se pudo crear la cuenta temporal');
    }
  };

  const handleEliminarCuentaTemporal = async (cuentaId) => {
    if (!esAdmin) return;
    if (!window.confirm('¿Eliminar esta cuenta temporal?')) return;

    try {
      if (online && token) {
        await fetch(`${API_URL}/api/finanzas/cuentas-temporales/${cuentaId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        }).catch(() => {});
      }
      const filtradas = cuentasTemporales.filter((c) => c.id !== cuentaId);
      setCuentasTemporales(filtradas);
      guardarSeguro('agro_cuentas_temporales', JSON.stringify(filtradas));
      setMensajeEstado('Cuenta temporal eliminada.');
    } catch (err) {
      setMensajeEstado(err.message || 'Error al eliminar cuenta temporal');
    }
  };

  const handleEliminarCuentaPersonal = async (cuentaObj) => {
    if (!esAdmin || !cuentaObj) return;
    if (!window.confirm(`¿Eliminar por completo la cuenta de ${cuentaObj.nombre || cuentaObj.email}?`)) {
      return;
    }

    try {
      if (online && token && cuentaObj.id) {
        await fetch(`${API_URL}/api/finanzas/usuarios/${cuentaObj.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        }).catch(() => {});
      }
      const filtradas = personalCuentas.filter(
        (p) => (p.id && p.id !== cuentaObj.id) || (p.email && p.email !== cuentaObj.email)
      );
      setPersonalCuentas(filtradas);
      guardarSeguro('agro_personal_cuentas', JSON.stringify(filtradas));
      setMensajeEstado(`Cuenta de ${cuentaObj.nombre || cuentaObj.email} eliminada.`);
    } catch (err) {
      setMensajeEstado(err.message || 'Error al eliminar la cuenta');
    }
  };

  const handleEliminarEmpresaCompleta = async () => {
    if (!esAdmin) return;
    const confirmacion = window.prompt(
      'ATENCIÓN: Esto eliminará por completo la empresa, sus cuentas y sus datos en la app. Escribe ELIMINAR para confirmar:'
    );
    if (String(confirmacion || '').trim().toUpperCase() !== 'ELIMINAR') {
      setMensajeEstado('Eliminación completa cancelada.');
      return;
    }

    try {
      if (online && token) {
        await fetch(`${API_URL}/api/finanzas/empresa-completa`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        }).catch(() => {});
      }

      [
        'agro_token',
        'agro_usuario',
        'agro_datos_empresa',
        'agro_derivados',
        'agro_inv_mantenimiento',
        'agro_cuentas_temporales',
        'agro_personal_cuentas',
        'agro_precios_por_lote'
      ].forEach((k) => borrarSeguro(k));

      if (db.lotes) await db.lotes.clear().catch(() => {});
      if (db.gastos) await db.gastos.clear().catch(() => {});
      if (db.seguimientos) await db.seguimientos.clear().catch(() => {});

      setLotes([]);
      setMovimientos([]);
      setSeguimientos([]);
      setDerivados([]);
      setInventarioMantenimiento([]);
      setCuentasTemporales([]);
      setPersonalCuentas([]);
      setPreciosPorLote({});
      setToken('');
      setUsuario(null);
      setFacturaVisible(null);
    } catch (err) {
      setMensajeEstado(err.message || 'Error al eliminar la empresa y sus cuentas');
    }
  };

  const handleGuardarPreciosLote = async (e) => {
    e.preventDefault();
    if (!esAdmin || !lotePrecioId) return;

    const limpios = {
      precio_leche: Math.max(0, Number(formPrecioLote.precio_leche || 0)),
      precio_huevo: Math.max(0, Number(formPrecioLote.precio_huevo || 0)),
      precio_carne_kg: Math.max(0, Number(formPrecioLote.precio_carne_kg || 0))
    };

    const siguienteMapa = { ...preciosPorLote, [lotePrecioId]: limpios };
    setPreciosPorLote(siguienteMapa);
    guardarSeguro('agro_precios_por_lote', JSON.stringify(siguienteMapa));

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/finanzas/precios`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ lote_id: lotePrecioId, ...limpios })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `Error HTTP ${res.status} al guardar precios del lote`);
        }
        if (Array.isArray(data.por_lote)) {
          const mapaServidor = {};
          for (const item of data.por_lote) {
            if (!item?.lote_id) continue;
            mapaServidor[item.lote_id] = {
              precio_leche: Number(item.precio_leche || 0),
              precio_huevo: Number(item.precio_huevo || 0),
              precio_carne_kg: Number(item.precio_carne_kg || 0)
            };
          }
          setPreciosPorLote(mapaServidor);
          guardarSeguro('agro_precios_por_lote', JSON.stringify(mapaServidor));
        }
      }
      const loteObj = lotes.find((l) => l.id === lotePrecioId);
      setMensajeEstado(
        `Precios guardados para el lote ${loteObj?.codigo || ''} ${loteObj?.nombre || ''}.`
      );
    } catch (err) {
      setMensajeEstado(err.message || 'Error al guardar precios del lote');
    }
  };

  const handleCrearLote = async (e) => {
    e.preventDefault();
    if (!esAdmin) return;

    const cantSolicitada = Math.max(1, Number(nuevoLote.cantidad_inicial || 0));
    const pesoProm = Math.max(0, Number(nuevoLote.peso_promedio_kg || 0));
    const esCompra = nuevoLote.origen_tipo === 'COMPRA';
    const costoCompra = esCompra ? Math.max(0, Number(nuevoLote.costo_compra_total || 0)) : 0;

    let cantidadFinal = cantSolicitada;
    let lotesDescontados = [];

    if (!esCompra) {
      const validas = nuevoLote.extracciones
        .map((ext) => ({
          lote_origen_id: ext.lote_origen_id,
          cantidad: Math.max(0, Number(ext.cantidad || 0))
        }))
        .filter((ext) => ext.lote_origen_id && ext.cantidad > 0);

      if (validas.length === 0) {
        setMensajeEstado('Selecciona al menos un lote existente y la cantidad a sacar.');
        return;
      }

      for (const ext of validas) {
        const origen = lotes.find((l) => l.id === ext.lote_origen_id);
        const disp = Number(origen?.cantidad_actual ?? origen?.cantidad_inicial ?? 0);
        if (!origen || ext.cantidad > disp) {
          setMensajeEstado(
            `La cantidad a sacar (${ext.cantidad}) supera lo disponible en ${origen?.codigo || 'el lote origen'} (${disp}).`
          );
          return;
        }
      }

      cantidadFinal = validas.reduce((acc, item) => acc + item.cantidad, 0);
      lotesDescontados = validas;
    }

    const lotePayload = {
      id: uuidv4(),
      codigo: nuevoLote.codigo.trim(),
      nombre: (nuevoLote.nombre || `${nuevoLote.tipo_animal} - ${nuevoLote.codigo}`).trim(),
      especie: nuevoLote.tipo_animal,
      origen_tipo: nuevoLote.origen_tipo,
      extracciones: lotesDescontados,
      producciones_habilitadas: nuevoLote.producciones,
      cantidad_inicial: cantidadFinal,
      cantidad_actual: cantidadFinal,
      peso_inicial_animal_kg: pesoProm,
      peso_promedio_kg: pesoProm,
      peso_final_kg: 0,
      carne_aprovechada_kg: 0,
      costo_compra_total: costoCompra,
      valor_venta_total: 0,
      fecha_inicio: nuevoLote.fecha_inicio,
      estado: 'ACTIVO',
      pendiente_sync: !online
    };

    let lotesActualizados = [lotePayload, ...lotes];
    if (!esCompra && lotesDescontados.length > 0) {
      lotesActualizados = lotesActualizados.map((l) => {
        const extMatch = lotesDescontados.find((x) => x.lote_origen_id === l.id);
        if (!extMatch) return l;
        const actual = Number(l.cantidad_actual ?? l.cantidad_inicial ?? 0);
        return { ...l, cantidad_actual: Math.max(0, actual - extMatch.cantidad) };
      });
    }

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/lotes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(lotePayload)
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo crear el lote');
        }
        await cargarDatosServidor();
      } else {
        setLotes(lotesActualizados);
        if (db.lotes) {
          await db.lotes.clear();
          await db.lotes.bulkPut(lotesActualizados);
        }
      }

      if (!lotePrecioId) setLotePrecioId(lotePayload.id);
      setNuevoLote({
        codigo: '',
        nombre: '',
        tipo_animal: nuevoLote.tipo_animal,
        cantidad_inicial: '',
        origen_tipo: 'COMPRA',
        costo_compra_total: '',
        extracciones: [{ lote_origen_id: '', cantidad: '' }],
        peso_promedio_kg: '',
        producciones: nuevoLote.producciones,
        fecha_inicio: new Date().toISOString().slice(0, 10)
      });
      setMensajeEstado('Lote creado correctamente.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleEliminarLote = async (loteId) => {
    if (!esAdmin) return;
    if (!window.confirm('¿Eliminar este lote y sus registros asociados?')) return;

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/lotes/${loteId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo eliminar el lote');
        }
      }
      setLotes((prev) => prev.filter((l) => l.id !== loteId));
      setSeguimientos((prev) => prev.filter((s) => s.lote_id !== loteId));
      setMovimientos((prev) => prev.filter((m) => m.lote_id !== loteId));
      if (db.lotes) await db.lotes.delete(loteId).catch(() => {});
      if (loteSeleccionadoId === loteId) setLoteSeleccionadoId(null);
      if (lotePrecioId === loteId) setLotePrecioId('');
      if (loteFiltroReporteId === loteId) setLoteFiltroReporteId('TODOS');
      setMensajeEstado('Lote eliminado.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleEliminarRegistroLote = async (seg) => {
    if (!esAdmin || !seg?.id) return;
    if (!window.confirm('¿Eliminar este reporte / registro del lote?')) return;

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/lotes/seguimientos/${seg.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo eliminar el reporte');
        }
        await cargarDatosServidor();
      } else {
        setSeguimientos((prev) => prev.filter((item) => item.id !== seg.id));
        if (db.seguimientos) await db.seguimientos.delete(seg.id).catch(() => {});
      }
      setMensajeEstado('Reporte eliminado.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleEliminarMovimiento = async (movId) => {
    if (!esAdmin) return;
    if (!window.confirm('¿Eliminar este movimiento contable?')) return;

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/finanzas/movimientos/${movId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo eliminar el movimiento');
        }
        setMovimientos((prev) => prev.filter((m) => m.id !== movId));
        if (db.gastos) await db.gastos.delete(movId).catch(() => {});
        await cargarDatosServidor();
      } else {
        setMovimientos((prev) => prev.filter((m) => m.id !== movId));
        if (db.gastos) await db.gastos.delete(movId).catch(() => {});
      }
      setMensajeEstado('Movimiento contable eliminado.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleResetearDatosEmpresa = async () => {
    if (!esAdmin) return;
    if (
      !window.confirm(
        '¿Eliminar TODA la información de lotes, seguimientos y contabilidad? Las cuentas se conservarán.'
      )
    ) {
      return;
    }

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/lotes/reset-datos`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo borrar toda la información');
        }
      }

      setLotes([]);
      setMovimientos([]);
      setSeguimientos([]);
      setDerivados([]);
      setInventarioMantenimiento([]);
      setLoteSeleccionadoId(null);
      setLoteFiltroReporteId('TODOS');
      guardarSeguro('agro_derivados', '[]');
      guardarSeguro('agro_inv_mantenimiento', '[]');
      if (db.lotes) await db.lotes.clear().catch(() => {});
      if (db.gastos) await db.gastos.clear().catch(() => {});
      if (db.seguimientos) await db.seguimientos.clear().catch(() => {});
      setMensajeEstado('Información de lotes y contabilidad eliminada.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleRegistrarSeguimiento = async (e, loteForzadoId = null) => {
    e.preventDefault();
    const targetLoteId = loteForzadoId || nuevoSeg.lote_id || lotes[0]?.id || '';
    if (!targetLoteId) {
      setMensajeEstado('Selecciona o crea un lote antes de registrar.');
      return;
    }

    const loteObj = lotes.find((l) => l.id === targetLoteId);
    const controlesValidos = obtenerControlesDisponiblesLote(loteObj);
    const tipoFinal = String(
      controlesValidos.some((c) => c.value === nuevoSeg.tipo_registro)
        ? nuevoSeg.tipo_registro
        : controlesValidos[0]?.value || 'PESO_KG'
    ).toUpperCase();

    const esSanidad = tipoFinal === 'SANIDAD';
    const mort = esSanidad ? 0 : Math.max(0, Number(nuevoSeg.mortalidad || 0));
    const ing = esSanidad ? 0 : Math.max(0, Number(nuevoSeg.ingresos_animales || 0));
    const val = esSanidad ? 0 : Number(nuevoSeg.valor_principal || 0);
    const alim = esSanidad ? 0 : Number(nuevoSeg.alimento_kg || 0);
    const cantActualPrevia = Number(loteObj?.cantidad_actual ?? loteObj?.cantidad_inicial ?? 0);
    const cantActualNueva = Math.max(0, cantActualPrevia + ing - mort);

    const registro = {
      id: uuidv4(),
      lote_id: targetLoteId,
      lote_codigo: loteObj?.codigo || '',
      lote_nombre: loteObj?.nombre || '',
      autor_nombre: usuario?.nombre || usuario?.email || 'Usuario',
      tipo_registro: tipoFinal,
      valor_principal: val,
      alimento_kg: alim,
      ingresos_animales: ing,
      mortalidad: mort,
      observaciones: nuevoSeg.observaciones.trim(),
      fecha_registro: nuevoSeg.fecha_registro,
      pendiente_sync: !online
    };

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/lotes/seguimientos`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(registro)
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Error al guardar registro');
        }
        const dataRes = await res.json().catch(() => ({}));
        const segGuardado = {
          ...(dataRes.seguimiento || registro),
          lote_id: targetLoteId,
          tipo_registro: tipoFinal,
          valor_principal: val,
          lote_codigo: loteObj?.codigo || registro.lote_codigo,
          lote_nombre: loteObj?.nombre || registro.lote_nombre,
          pendiente_sync: false
        };
        setSeguimientos((prev) => [segGuardado, ...prev]);
        if (db.seguimientos) await db.seguimientos.put(segGuardado);

        setLotes((prev) =>
          prev.map((l) =>
            l.id === targetLoteId
              ? {
                  ...l,
                  cantidad_actual:
                    dataRes.cantidad_actual !== undefined ? dataRes.cantidad_actual : cantActualNueva,
                  peso_final_kg:
                    dataRes.peso_final_kg !== undefined ? dataRes.peso_final_kg : l.peso_final_kg
                }
              : l
          )
        );
      } else {
        setSeguimientos((prev) => [registro, ...prev]);
        if (db.seguimientos) await db.seguimientos.put(registro);
        setLotes((prev) =>
          prev.map((l) =>
            l.id === targetLoteId
              ? {
                  ...l,
                  cantidad_actual: cantActualNueva,
                  peso_final_kg: tipoFinal === 'PESO_KG' && val > 0 ? val : l.peso_final_kg
                }
              : l
          )
        );
      }

      setNuevoSeg((prev) => ({
        ...prev,
        valor_principal: '',
        alimento_kg: '',
        ingresos_animales: '0',
        mortalidad: '0',
        observaciones: ''
      }));
      setMensajeEstado('Control diario guardado y sumado al inventario producido.');
    } catch (err) {
      setMensajeEstado(err.message || 'Error al guardar registro');
    }
  };

  const obtenerPrecioUnitarioLote = useCallback(
    (loteId, prodTipo) => {
      const pLote = obtenerPreciosDeLote(loteId);
      if (prodTipo === 'LECHE') return Number(pLote.precio_leche || 0);
      if (prodTipo === 'HUEVO') return Number(pLote.precio_huevo || 0);
      if (prodTipo === 'CARNE') return Number(pLote.precio_carne_kg || 0);
      return 0;
    },
    [obtenerPreciosDeLote]
  );

  const calcularDisponibleLote = useCallback(
    (loteId, prodTipo) => {
      const loteObj = lotes.find((l) => l.id === loteId);
      if (!loteObj) return { disponible: 0, producido: 0, vendido: 0, animalesActuales: 0 };

      const segs = seguimientos.filter((s) => s.lote_id === loteId);
      const salidasProd = movimientos.filter(
        (m) =>
          m.lote_id === loteId &&
          ['VENTA', 'FACTURA'].includes(String(m.tipo || '').toUpperCase()) &&
          String(m.producto_tipo || '').toUpperCase() === prodTipo
      );

      const vendidoDirecto = salidasProd.reduce((a, m) => a + Number(m.cantidad_producto || 0), 0);
      const vendidoEnFacturas = movimientos
        .filter((m) => String(m.tipo || '').toUpperCase() === 'FACTURA')
        .reduce((acc, m) => {
          const items = Array.isArray(m.items_factura) ? m.items_factura : [];
          return (
            acc +
            items
              .filter(
                (it) =>
                  String(it.producto_tipo || '').toUpperCase() === prodTipo &&
                  it.lote_id === loteId
              )
              .reduce((s, it) => s + Number(it.cantidad || 0), 0)
          );
        }, 0);

      const vendido = Math.max(vendidoDirecto, vendidoEnFacturas);
      const animalesActuales = Number(loteObj.cantidad_actual ?? loteObj.cantidad_inicial ?? 0);

      if (prodTipo === 'LECHE') {
        const producido = segs
          .filter((s) => ['LECHE_LITROS', 'LECHE'].includes(String(s.tipo_registro || '').toUpperCase()))
          .reduce((a, s) => a + Number(s.valor_principal || 0), 0);
        return { disponible: Math.max(0, producido - vendido), producido, vendido, animalesActuales };
      }

      if (prodTipo === 'HUEVO') {
        const producido = segs
          .filter((s) => ['HUEVOS', 'HUEVO'].includes(String(s.tipo_registro || '').toUpperCase()))
          .reduce((a, s) => a + Number(s.valor_principal || 0), 0);
        return { disponible: Math.max(0, producido - vendido), producido, vendido, animalesActuales };
      }

      const pesoDiario = segs
        .filter((s) => ['PESO_KG', 'CARNE_KG', 'CARNE'].includes(String(s.tipo_registro || '').toUpperCase()))
        .reduce((a, s) => a + Number(s.valor_principal || 0), 0);
      const basePeso = Math.max(pesoDiario, Number(loteObj.peso_final_kg || 0));
      return { disponible: Math.max(0, basePeso - vendido), producido: basePeso, vendido, animalesActuales };
    },
    [lotes, seguimientos, movimientos]
  );

  const opcionesInventarioFactura = useMemo(() => {
    const lista = [];

    for (const l of lotes) {
      const pLote = obtenerPreciosDeLote(l.id);

      const dispHuevo = calcularDisponibleLote(l.id, 'HUEVO');
      if (dispHuevo.disponible > 0) {
        lista.push({
          key: `LOTE:${l.id}:HUEVO`,
          label: `${l.codigo} - Huevos (Disp: ${dispHuevo.disponible} und • $${Number(pLote.precio_huevo || 0).toLocaleString()}/und)`,
          producto: `Huevos (${l.codigo})`,
          producto_tipo: 'HUEVO',
          lote_id: l.id,
          derivado_id: null,
          mantenimiento_id: null,
          disponible: dispHuevo.disponible,
          precio_unitario: Number(pLote.precio_huevo || 0)
        });
      }

      const dispLeche = calcularDisponibleLote(l.id, 'LECHE');
      if (dispLeche.disponible > 0) {
        lista.push({
          key: `LOTE:${l.id}:LECHE`,
          label: `${l.codigo} - Leche (Disp: ${dispLeche.disponible} L • $${Number(pLote.precio_leche || 0).toLocaleString()}/L)`,
          producto: `Leche (${l.codigo})`,
          producto_tipo: 'LECHE',
          lote_id: l.id,
          derivado_id: null,
          mantenimiento_id: null,
          disponible: dispLeche.disponible,
          precio_unitario: Number(pLote.precio_leche || 0)
        });
      }

      const dispCarne = calcularDisponibleLote(l.id, 'CARNE');
      if (dispCarne.disponible > 0) {
        lista.push({
          key: `LOTE:${l.id}:CARNE`,
          label: `${l.codigo} - Carne (Disp: ${dispCarne.disponible} kg • $${Number(pLote.precio_carne_kg || 0).toLocaleString()}/kg)`,
          producto: `Carne (${l.codigo})`,
          producto_tipo: 'CARNE',
          lote_id: l.id,
          derivado_id: null,
          mantenimiento_id: null,
          disponible: dispCarne.disponible,
          precio_unitario: Number(pLote.precio_carne_kg || 0)
        });
      }
    }

    for (const d of derivados) {
      const dispD = Number(d.cantidad_derivada || 0);
      if (dispD > 0) {
        lista.push({
          key: `DER:${d.id}`,
          label: `Derivado: ${d.nombre_derivado} (Disp: ${dispD} ${d.unidad} • $${Number(d.precio_unitario || 0).toLocaleString()}/${d.unidad})`,
          producto: `${d.nombre_derivado} (${d.unidad})`,
          producto_tipo: 'DERIVADO',
          lote_id: d.lote_origen_id || null,
          derivado_id: d.id,
          mantenimiento_id: null,
          disponible: dispD,
          precio_unitario: Number(d.precio_unitario || 0)
        });
      }
    }

    for (const m of inventarioMantenimiento) {
      const dispM = Number(m.cantidad_disponible || 0);
      if (dispM > 0) {
        lista.push({
          key: `MANT:${m.id}`,
          label: `Mantenimiento: ${m.nombre_insumo} (Disp: ${dispM} ${m.unidad} • $${Number(m.costo_unitario || 0).toLocaleString()}/${m.unidad})`,
          producto: `${m.nombre_insumo} (${m.unidad})`,
          producto_tipo: 'MANTENIMIENTO',
          lote_id: null,
          derivado_id: null,
          mantenimiento_id: m.id,
          disponible: dispM,
          precio_unitario: Number(m.costo_unitario || 0)
        });
      }
    }

    return lista;
  }, [lotes, derivados, inventarioMantenimiento, calcularDisponibleLote, obtenerPreciosDeLote]);

  const derivadoSeleccionado = useMemo(
    () => derivados.find((d) => d.id === ventaProducto.derivado_id) || derivados[0] || null,
    [derivados, ventaProducto.derivado_id]
  );

  const handleVenderProducto = async (e) => {
    e.preventDefault();
    const prodTipo = ventaProducto.producto_tipo;
    const cantProd = Math.max(0, Number(ventaProducto.cantidad_producto || 0));

    if (cantProd <= 0) {
      setMensajeEstado('Ingresa la cantidad vendida.');
      return;
    }

    if (prodTipo === 'DERIVADO') {
      if (!derivadoSeleccionado) {
        setMensajeEstado('No hay productos derivados creados para vender.');
        return;
      }
      const dispDer = Number(derivadoSeleccionado.cantidad_derivada || 0);
      const precioDer = Number(derivadoSeleccionado.precio_unitario || 0);
      if (cantProd > dispDer) {
        setMensajeEstado(
          `Bloqueado: la cantidad (${cantProd}) supera el stock del derivado (${dispDer} ${derivadoSeleccionado.unidad}).`
        );
        return;
      }
      if (precioDer <= 0) {
        setMensajeEstado('Configura el precio unitario del producto derivado antes de vender.');
        return;
      }

      const montoDer = Number((cantProd * precioDer).toFixed(2));
      const descDer =
        ventaProducto.descripcion.trim() ||
        `Venta de ${cantProd} ${derivadoSeleccionado.unidad} de ${derivadoSeleccionado.nombre_derivado}`;

      const movId = uuidv4();
      try {
        if (online && token) {
          const fd = new FormData();
          fd.append('id', movId);
          fd.append('lote_id', derivadoSeleccionado.lote_origen_id || ventaProducto.lote_id || '');
          fd.append('derivado_id', derivadoSeleccionado.id);
          fd.append('tipo', 'VENTA');
          fd.append('categoria', 'VENTA_DERIVADO');
          fd.append('producto_tipo', 'DERIVADO');
          fd.append('cantidad_producto', String(cantProd));
          fd.append('descripcion', descDer);
          fd.append('monto', String(montoDer));
          fd.append('fecha', ventaProducto.fecha);

          const res = await fetch(`${API_URL}/api/finanzas/gastos`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: fd
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || 'No se pudo registrar la venta del derivado');
          }
          await cargarDatosServidor();
        } else {
          const sigDerivados = derivados.map((d) =>
            d.id === derivadoSeleccionado.id
              ? { ...d, cantidad_derivada: Math.max(0, Number(d.cantidad_derivada || 0) - cantProd) }
              : d
          );
          setDerivados(sigDerivados);
          guardarSeguro('agro_derivados', JSON.stringify(sigDerivados));

          const movOffline = {
            id: movId,
            lote_id: derivadoSeleccionado.lote_origen_id || null,
            derivado_id: derivadoSeleccionado.id,
            tipo: 'VENTA',
            categoria: 'VENTA_DERIVADO',
            producto_tipo: 'DERIVADO',
            cantidad_producto: cantProd,
            precio_unitario: precioDer,
            descripcion: descDer,
            monto: montoDer,
            fecha: ventaProducto.fecha,
            pendiente_sync: true
          };
          setMovimientos((prev) => [movOffline, ...prev]);
          if (db.gastos) await db.gastos.put(movOffline);
        }

        setVentaProducto((prev) => ({ ...prev, cantidad_producto: '', descripcion: '' }));
        setMensajeEstado(`Venta registrada y descontada del inventario por $${montoDer.toLocaleString()}.`);
      } catch (err) {
        setMensajeEstado(err.message);
      }
      return;
    }

    const targetLoteId = ventaProducto.lote_id || lotes[0]?.id || '';
    if (!targetLoteId) {
      setMensajeEstado('Selecciona un lote para registrar la venta.');
      return;
    }

    const precioUnit = obtenerPrecioUnitarioLote(targetLoteId, prodTipo);
    if (precioUnit <= 0) {
      setMensajeEstado(`Configura el precio de ${prodTipo} para este lote antes de vender.`);
      return;
    }

    const loteObj = lotes.find((l) => l.id === targetLoteId);
    const cantAnimalesDesc =
      prodTipo === 'CARNE' ? Math.max(1, Number(ventaProducto.cantidad_animales || 1)) : 0;

    const infoDisp = calcularDisponibleLote(targetLoteId, prodTipo);
    if (
      cantProd > infoDisp.disponible ||
      (prodTipo === 'CARNE' && cantAnimalesDesc > infoDisp.animalesActuales)
    ) {
      setMensajeEstado(
        `Bloqueado: la cantidad (${cantProd}) supera el disponible en el lote (${infoDisp.disponible}).`
      );
      return;
    }

    const montoCalculado = Number((cantProd * precioUnit).toFixed(2));
    const pesoFinalLote =
      prodTipo === 'CARNE'
        ? Math.max(0, Number(ventaProducto.peso_final_kg || cantProd))
        : Number(loteObj?.peso_final_kg || 0);

    const descFinal =
      ventaProducto.descripcion.trim() ||
      `Venta de ${cantProd} ${
        prodTipo === 'LECHE' ? 'L de leche' : prodTipo === 'HUEVO' ? 'huevos' : 'kg de carne'
      }`;

    const movId = uuidv4();
    try {
      if (online && token) {
        const formData = new FormData();
        formData.append('id', movId);
        formData.append('lote_id', targetLoteId);
        formData.append('tipo', 'VENTA');
        formData.append('categoria', `VENTA_${prodTipo}`);
        formData.append('producto_tipo', prodTipo);
        formData.append('cantidad_producto', String(cantProd));
        formData.append('descripcion', descFinal);
        formData.append('cantidad_animales', String(cantAnimalesDesc));
        formData.append('peso_final_kg', String(pesoFinalLote));
        formData.append('monto', String(montoCalculado));
        formData.append('fecha', ventaProducto.fecha);

        const res = await fetch(`${API_URL}/api/finanzas/gastos`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo registrar la venta');
        }
        await cargarDatosServidor();
      } else {
        const movOffline = {
          id: movId,
          lote_id: targetLoteId,
          lote_codigo: loteObj?.codigo || '',
          lote_nombre: loteObj?.nombre || '',
          tipo: 'VENTA',
          categoria: `VENTA_${prodTipo}`,
          producto_tipo: prodTipo,
          cantidad_producto: cantProd,
          precio_unitario: precioUnit,
          descripcion: descFinal,
          cantidad_animales: cantAnimalesDesc,
          peso_final_kg: pesoFinalLote,
          monto: montoCalculado,
          fecha: ventaProducto.fecha,
          pendiente_sync: true
        };
        setMovimientos((prev) => [movOffline, ...prev]);
        if (db.gastos) await db.gastos.put(movOffline);
      }

      setVentaProducto((prev) => ({
        ...prev,
        cantidad_producto: '',
        peso_final_kg: '',
        descripcion: ''
      }));
      setMensajeEstado(`Venta registrada y descontada del inventario por $${montoCalculado.toLocaleString()}.`);
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const calcularTotalesFacturaVenta = useCallback((itemsArr, ivaStr) => {
    const subtotal = (itemsArr || []).reduce((acc, item) => {
      const c = Number(item.cantidad || 0);
      const p = Number(item.precio_unitario || 0);
      return acc + c * p;
    }, 0);
    const ivaPct = Math.max(0, Number(ivaStr || 0));
    const ivaMonto = Number((subtotal * (ivaPct / 100)).toFixed(2));
    const total = Number((subtotal + ivaMonto).toFixed(2));
    return { subtotal: Number(subtotal.toFixed(2)), ivaPct, ivaMonto, total };
  }, []);

  const actualizarItemsFacturaVenta = (itemsActualizados, ivaOverride = null) => {
    const ivaActual = ivaOverride !== null ? ivaOverride : facturaVenta.iva_porcentaje;
    const { total } = calcularTotalesFacturaVenta(itemsActualizados, ivaActual);

    const resumen = itemsActualizados
      .filter((i) => String(i.producto || '').trim())
      .map((i) => `${Number(i.cantidad || 0)} x ${String(i.producto).trim()}`)
      .join(', ');

    setFacturaVenta((prev) => ({
      ...prev,
      iva_porcentaje: ivaActual,
      items_factura: itemsActualizados,
      monto: total > 0 ? String(total) : '',
      cliente_o_desc: prev.cliente_o_desc || (resumen ? `Factura: ${resumen}` : '')
    }));
  };

  const handleSeleccionarItemInventarioFactura = (idx, origenKey) => {
    const encontrado = opcionesInventarioFactura.find((op) => op.key === origenKey);
    const copia = [...facturaVenta.items_factura];
    if (!encontrado) {
      copia[idx] = {
        ...copia[idx],
        origen_key: '',
        producto_tipo: '',
        lote_id: '',
        derivado_id: '',
        mantenimiento_id: '',
        disponible_ref: null
      };
      actualizarItemsFacturaVenta(copia);
      return;
    }

    copia[idx] = {
      ...copia[idx],
      origen_key: encontrado.key,
      producto: encontrado.producto,
      producto_tipo: encontrado.producto_tipo,
      lote_id: encontrado.lote_id || '',
      derivado_id: encontrado.derivado_id || '',
      mantenimiento_id: encontrado.mantenimiento_id || '',
      disponible_ref: encontrado.disponible,
      precio_unitario: String(encontrado.precio_unitario || 0)
    };
    actualizarItemsFacturaVenta(copia);
  };

  const handleCrearFacturaVenta = async (e) => {
    e.preventDefault();

    const itemsLimpias = (facturaVenta.items_factura || [])
      .map((it) => {
        const cant = Math.max(0, Number(it.cantidad || 0));
        const precio = Math.max(0, Number(it.precio_unitario || 0));
        return {
          origen_key: it.origen_key || '',
          producto: String(it.producto || '').trim(),
          producto_tipo: it.producto_tipo || null,
          lote_id: it.lote_id || null,
          derivado_id: it.derivado_id || null,
          mantenimiento_id: it.mantenimiento_id || null,
          disponible_ref: it.disponible_ref,
          cantidad: cant,
          precio_unitario: precio,
          subtotal: Number((cant * precio).toFixed(2))
        };
      })
      .filter((it) => it.producto && it.cantidad > 0);

    if (itemsLimpias.length === 0) {
      setMensajeEstado('Agrega al menos un producto con cantidad mayor a cero.');
      return;
    }

    for (const it of itemsLimpias) {
      if (
        it.disponible_ref !== null &&
        it.disponible_ref !== undefined &&
        it.cantidad > Number(it.disponible_ref)
      ) {
        setMensajeEstado(
          `Bloqueado: "${it.producto}" (${it.cantidad}) supera el stock disponible en inventario (${it.disponible_ref}).`
        );
        return;
      }
    }

    const { subtotal, ivaPct, ivaMonto, total } = calcularTotalesFacturaVenta(
      itemsLimpias,
      facturaVenta.iva_porcentaje
    );

    const clienteNombre =
      facturaVenta.cliente_nombre.trim() ||
      facturaVenta.cliente_o_desc.trim() ||
      'Consumidor Final';
    const clienteNit = facturaVenta.cliente_nit.trim() || '222222222222';
    const descFinal =
      facturaVenta.cliente_o_desc.trim() ||
      `Factura ${facturaVenta.numero_factura} - ${clienteNombre}`;
    const loteObj = lotes.find((l) => l.id === facturaVenta.lote_id);
    const movId = uuidv4();

    const docFactura = {
      id: movId,
      numero_factura: facturaVenta.numero_factura || `FV-${movId.slice(0, 6).toUpperCase()}`,
      fecha: facturaVenta.fecha,
      empresa: datosEmpresa,
      cliente: {
        nombre: clienteNombre,
        nit: clienteNit,
        forma_pago: facturaVenta.forma_pago,
        medio_pago: facturaVenta.medio_pago
      },
      items: itemsLimpias,
      subtotal,
      ivaPct,
      ivaMonto,
      total,
      elaborado_por: nombreUsuario
    };

    try {
      if (online && token) {
        const fd = new FormData();
        fd.append('id', movId);
        if (facturaVenta.lote_id) fd.append('lote_id', facturaVenta.lote_id);
        fd.append('tipo', 'FACTURA');
        fd.append('categoria', 'FACTURA_VENTA');
        fd.append('descripcion', descFinal);
        fd.append('monto', String(total));
        fd.append('fecha', facturaVenta.fecha);
        fd.append('items_factura', JSON.stringify(itemsLimpias));
        fd.append('numero_factura', docFactura.numero_factura);
        fd.append('cliente_nombre', clienteNombre);
        fd.append('cliente_nit', clienteNit);
        fd.append('forma_pago', facturaVenta.forma_pago);
        fd.append('medio_pago', facturaVenta.medio_pago);
        fd.append('iva_porcentaje', String(ivaPct));
        if (facturaVenta.archivo) {
          fd.append('factura', facturaVenta.archivo);
        }

        const res = await fetch(`${API_URL}/api/finanzas/gastos`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'No se pudo guardar la factura de venta');
        }
        await cargarDatosServidor();
      } else {
        const movOffline = {
          id: movId,
          lote_id: facturaVenta.lote_id || null,
          lote_codigo: loteObj?.codigo || '',
          lote_nombre: loteObj?.nombre || '',
          tipo: 'FACTURA',
          categoria: 'FACTURA_VENTA',
          descripcion: descFinal,
          monto: total,
          fecha: facturaVenta.fecha,
          items_factura: itemsLimpias,
          documento_factura: docFactura,
          autor_nombre: nombreUsuario,
          pendiente_sync: true
        };
        setMovimientos((prev) => [movOffline, ...prev]);
        if (db.gastos) await db.gastos.put(movOffline);

        let sigDerivados = [...derivados];
        let sigMant = [...inventarioMantenimiento];

        for (const it of itemsLimpias) {
          if (it.producto_tipo === 'DERIVADO' && it.derivado_id) {
            sigDerivados = sigDerivados.map((d) =>
              d.id === it.derivado_id
                ? {
                    ...d,
                    cantidad_derivada: Math.max(0, Number(d.cantidad_derivada || 0) - it.cantidad)
                  }
                : d
            );
          } else if (it.producto_tipo === 'MANTENIMIENTO' && it.mantenimiento_id) {
            sigMant = sigMant.map((m) =>
              m.id === it.mantenimiento_id
                ? {
                    ...m,
                    cantidad_disponible: Math.max(
                      0,
                      Number(m.cantidad_disponible || 0) - it.cantidad
                    )
                  }
                : m
            );
          }
        }

        setDerivados(sigDerivados);
        setInventarioMantenimiento(sigMant);
        guardarSeguro('agro_derivados', JSON.stringify(sigDerivados));
        guardarSeguro('agro_inv_mantenimiento', JSON.stringify(sigMant));
      }

      setFacturaVisible(docFactura);
      const sigConsecutivo = `FV-${String(Math.floor(Math.random() * 9000) + 1000)}`;
      setFacturaVenta({
        numero_factura: sigConsecutivo,
        lote_id: '',
        cliente_nombre: '',
        cliente_nit: '',
        cliente_o_desc: '',
        forma_pago: 'CONTADO',
        medio_pago: 'EFECTIVO',
        iva_porcentaje: '0',
        items_factura: [
          {
            origen_key: '',
            producto: '',
            producto_tipo: '',
            lote_id: '',
            derivado_id: '',
            mantenimiento_id: '',
            disponible_ref: null,
            cantidad: '1',
            precio_unitario: ''
          }
        ],
        monto: '',
        fecha: new Date().toISOString().slice(0, 10),
        archivo: null
      });
      setMensajeEstado(
        `Factura ${docFactura.numero_factura} emitida por $${total.toLocaleString()} y descontada del inventario.`
      );
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const abrirDocumentoDeMovimiento = (mov) => {
    if (mov?.documento_factura) {
      setFacturaVisible(mov.documento_factura);
      return;
    }
    const items =
      Array.isArray(mov?.items_factura) && mov.items_factura.length > 0
        ? mov.items_factura
        : [
            {
              producto: mov?.descripcion || 'Producto',
              cantidad: Number(mov?.cantidad_producto || 1),
              precio_unitario: Number(mov?.precio_unitario || mov?.monto || 0),
              subtotal: Number(mov?.monto || 0)
            }
          ];
    const subtotal = items.reduce((a, x) => a + Number(x.subtotal || 0), 0);
    const total = Number(mov?.monto || subtotal);
    setFacturaVisible({
      id: mov.id,
      numero_factura: `FV-${String(mov.id || '').slice(0, 6).toUpperCase()}`,
      fecha: mov.fecha || new Date().toISOString().slice(0, 10),
      empresa: datosEmpresa,
      cliente: {
        nombre: mov.descripcion || 'Cliente General',
        nit: '222222222222',
        forma_pago: 'CONTADO',
        medio_pago: 'EFECTIVO'
      },
      items,
      subtotal,
      ivaPct: 0,
      ivaMonto: 0,
      total,
      elaborado_por: mov.autor_nombre || nombreUsuario
    });
  };

  const actualizarItemsFacturaCompra = (itemsActualizados) => {
    const totalCalculado = itemsActualizados.reduce((acc, item) => {
      const c = Number(item.cantidad || 0);
      const p = Number(item.precio_unitario || 0);
      return acc + c * p;
    }, 0);

    setNuevoMov((prev) => ({
      ...prev,
      items_factura: itemsActualizados,
      monto: totalCalculado > 0 ? String(Number(totalCalculado.toFixed(2))) : prev.monto
    }));
  };

  const handleSeleccionarFacturaCompra = async (archivo) => {
    if (!archivo) return;
    let textoOcr = nuevoMov.texto_factura_ocr || '';
    try {
      if (archivo.type === 'text/plain' && archivo.text) {
        textoOcr = await archivo.text();
      }
    } catch {
      // Continúa sin OCR
    }
    const detectado = analizarFacturaLocal(textoOcr, archivo.name);
    setNuevoMov((prev) => ({
      ...prev,
      archivo,
      texto_factura_ocr: textoOcr,
      categoria: detectado.tipo_gasto || prev.categoria,
      monto:
        Number(detectado.monto_detectado || 0) > 0
          ? String(detectado.monto_detectado)
          : prev.monto,
      descripcion: prev.descripcion || `Factura compra ${archivo.name}`
    }));
  };

  const handleRegistrarMovimiento = async (e) => {
    e.preventDefault();
    if (!esAdmin) return;

    const loteObj = lotes.find((l) => l.id === nuevoMov.lote_id);
    const itemsLimpias = (nuevoMov.items_factura || [])
      .map((it) => ({
        producto: String(it.producto || '').trim(),
        cantidad: Math.max(0, Number(it.cantidad || 0)),
        precio_unitario: Math.max(0, Number(it.precio_unitario || 0)),
        subtotal: Number(
          (
            Math.max(0, Number(it.cantidad || 0)) *
            Math.max(0, Number(it.precio_unitario || 0))
          ).toFixed(2)
        )
      }))
      .filter((it) => it.producto);

    const sumaItems = itemsLimpias.reduce((acc, it) => acc + it.subtotal, 0);
    const montoNum = sumaItems > 0 ? Number(sumaItems.toFixed(2)) : Number(nuevoMov.monto || 0);
    const tipoNorm = String(nuevoMov.tipo || 'COMPRA').toUpperCase();
    const movId = uuidv4();

    const descFinal =
      nuevoMov.descripcion.trim() ||
      (itemsLimpias.length > 0
        ? `${tipoNorm}: ${itemsLimpias.map((i) => `${i.cantidad} ${i.producto}`).join(', ')}`
        : 'Movimiento financiero');

    try {
      if (online && token) {
        const formData = new FormData();
        formData.append('id', movId);
        formData.append('lote_id', nuevoMov.lote_id);
        formData.append('tipo', tipoNorm);
        formData.append('categoria', nuevoMov.categoria);
        formData.append('descripcion', descFinal);
        formData.append('monto', String(montoNum));
        formData.append('fecha', nuevoMov.fecha);
        formData.append('items_factura', JSON.stringify(itemsLimpias));
        if (nuevoMov.archivo) {
          formData.append('factura', nuevoMov.archivo);
        }

        const res = await fetch(`${API_URL}/api/finanzas/gastos`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Error al registrar movimiento financiero');
        }
        await cargarDatosServidor();
      } else {
        const movOffline = {
          id: movId,
          lote_id: nuevoMov.lote_id || null,
          lote_codigo: loteObj?.codigo || '',
          lote_nombre: loteObj?.nombre || '',
          tipo: tipoNorm,
          categoria: nuevoMov.categoria,
          descripcion: descFinal,
          monto: montoNum,
          fecha: nuevoMov.fecha,
          items_factura: itemsLimpias,
          pendiente_sync: true
        };
        setMovimientos((prev) => [movOffline, ...prev]);
        if (db.gastos) await db.gastos.put(movOffline);
      }

      if (itemsLimpias.length > 0) {
        const nuevosInsumos = itemsLimpias.map((it) => ({
          id: uuidv4(),
          nombre_insumo: it.producto,
          categoria: nuevoMov.categoria || 'MANTENIMIENTO',
          unidad: 'und',
          cantidad_disponible: it.cantidad,
          costo_unitario: it.precio_unitario,
          fecha_actualizacion: nuevoMov.fecha
        }));
        const listaMant = [...nuevosInsumos, ...inventarioMantenimiento];
        setInventarioMantenimiento(listaMant);
        guardarSeguro('agro_inv_mantenimiento', JSON.stringify(listaMant));
      }

      setNuevoMov({
        lote_id: '',
        tipo: 'COMPRA',
        categoria: 'MANTENIMIENTO',
        descripcion: '',
        texto_factura_ocr: '',
        productos_detectados: [],
        items_factura: [{ producto: '', cantidad: '1', precio_unitario: '' }],
        cantidad_animales: '0',
        peso_final_kg: '',
        monto: '',
        fecha: new Date().toISOString().slice(0, 10),
        archivo: null
      });
      setMensajeEstado('Compra/gasto guardado y sumado al inventario de mantenimiento.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleCrearDerivado = async (e) => {
    e.preventDefault();
    const targetLoteId = nuevoDerivado.lote_origen_id || lotes[0]?.id || '';
    const cantDerivada = Math.max(0.01, Number(nuevoDerivado.cantidad_derivada || 0));
    const cantInsumo = Math.max(0.01, Number(nuevoDerivado.cantidad_insumo || 0));
    const precioUnit = Math.max(0, Number(nuevoDerivado.precio_unitario || 0));
    const nombreDer = nuevoDerivado.nombre_derivado.trim();

    if (!nombreDer) {
      setMensajeEstado('Escribe el nombre del producto derivado (ej. Queso, Yogur).');
      return;
    }

    const loteObj = lotes.find((l) => l.id === targetLoteId);
    const payload = {
      id: uuidv4(),
      lote_origen_id: targetLoteId || null,
      lote_codigo: loteObj?.codigo || '',
      lote_nombre: loteObj?.nombre || '',
      insumo_base: nuevoDerivado.insumo_base,
      cantidad_insumo: cantInsumo,
      nombre_derivado: nombreDer,
      cantidad_derivada: cantDerivada,
      unidad: nuevoDerivado.unidad,
      precio_unitario: precioUnit,
      fecha: nuevoDerivado.fecha
    };

    try {
      if (online && token) {
        const res = await fetch(`${API_URL}/api/finanzas/derivados`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          await cargarDatosServidor();
          setNuevoDerivado((prev) => ({
            ...prev,
            cantidad_insumo: '',
            nombre_derivado: '',
            cantidad_derivada: '',
            precio_unitario: ''
          }));
          setMensajeEstado(`Producto derivado "${nombreDer}" agregado al inventario producido.`);
          return;
        }
      }

      const actualizada = [payload, ...derivados];
      setDerivados(actualizada);
      guardarSeguro('agro_derivados', JSON.stringify(actualizada));
      setVentaProducto((prev) => ({ ...prev, derivado_id: payload.id }));
      setNuevoDerivado((prev) => ({
        ...prev,
        cantidad_insumo: '',
        nombre_derivado: '',
        cantidad_derivada: '',
        precio_unitario: ''
      }));
      setMensajeEstado(`Producto derivado "${nombreDer}" agregado al inventario producido.`);
    } catch (err) {
      setMensajeEstado(err.message || 'Error al crear producto derivado');
    }
  };

  const handleSincronizarTodo = async () => {
    if (!online || !token) {
      setMensajeEstado('Necesitas conexión a internet y sesión válida para sincronizar.');
      return;
    }

    setSincronizando(true);
    try {
      const pendientesLotes = lotes.filter((l) => l.pendiente_sync);
      const pendientesSeg = seguimientos.filter((s) => s.pendiente_sync);
      const pendientesMov = movimientos.filter((m) => m.pendiente_sync);

      if (pendientesLotes.length > 0 || pendientesSeg.length > 0) {
        const resSeg = await fetch(`${API_URL}/api/lotes/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ lotes: pendientesLotes, seguimientos: pendientesSeg })
        });
        if (!resSeg.ok) {
          const errData = await resSeg.json().catch(() => ({}));
          throw new Error(errData.error || 'Error sincronizando lotes y seguimientos');
        }
      }

      if ((esAdmin || esOperario) && pendientesMov.length > 0) {
        const resMov = await fetch(`${API_URL}/api/finanzas/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ movimientos: pendientesMov })
        });
        if (!resMov.ok) {
          const errData = await resMov.json().catch(() => ({}));
          throw new Error(errData.error || 'Error sincronizando movimientos financieros');
        }
      }

      await cargarDatosServidor();
      setMensajeEstado('Sincronización completada con el servidor.');
    } catch (err) {
      setMensajeEstado(err.message);
    } finally {
      setSincronizando(false);
    }
  };

  if (!usuario) {
    return <LoginView onLoginSuccess={handleLoginSuccess} />;
  }

  const nombreUsuario = usuario?.nombre || usuario?.email || 'Usuario';
  const loteSegActivo = lotes.find((l) => l.id === (nuevoSeg.lote_id || lotes[0]?.id)) || null;
  const controlesLoteActivo = obtenerControlesDisponiblesLote(loteSegActivo);
  const esFormularioSanidad = esTecnico || nuevoSeg.tipo_registro === 'SANIDAD';

  const totalPendientes =
    lotes.filter((l) => l.pendiente_sync).length +
    seguimientos.filter((s) => s.pendiente_sync).length +
    movimientos.filter((m) => m.pendiente_sync).length;

  const totalIngresosVentas = movimientos
    .filter((m) => ['VENTA', 'FACTURA'].includes(String(m.tipo || '').toUpperCase()))
    .reduce((acc, m) => acc + Number(m.monto || 0), 0);

  const totalEgresos = movimientos
    .filter((m) => !['VENTA', 'FACTURA'].includes(String(m.tipo || '').toUpperCase()))
    .reduce((acc, m) => acc + Number(m.monto || 0), 0);

  const balanceNeto = totalIngresosVentas - totalEgresos;
  const loteDetalle = lotes.find((l) => l.id === loteSeleccionadoId) || null;
  const seguimientosLoteDetalle = loteDetalle
    ? seguimientos.filter((s) => s.lote_id === loteDetalle.id)
    : [];
  const ventasLoteDetalle = loteDetalle
    ? movimientos.filter((m) => m.lote_id === loteDetalle.id)
    : [];

  const seguimientosFiltradosReporte =
    loteFiltroReporteId === 'TODOS'
      ? seguimientos
      : seguimientos.filter((s) => s.lote_id === loteFiltroReporteId);

  const loteVentaIdActivo = ventaProducto.lote_id || lotes[0]?.id || '';
  const preciosLoteVenta = obtenerPreciosDeLote(loteVentaIdActivo);
  const cantidadVentaNum = Number(ventaProducto.cantidad_producto || 0);
  const cantAnimalesCarneNum = Math.max(1, Number(ventaProducto.cantidad_animales || 1));

  const esVentaDerivado = ventaProducto.producto_tipo === 'DERIVADO';
  const precioVentaActual = esVentaDerivado
    ? Number(derivadoSeleccionado?.precio_unitario || 0)
    : obtenerPrecioUnitarioLote(loteVentaIdActivo, ventaProducto.producto_tipo);

  const dispVentaActual = esVentaDerivado
    ? {
        disponible: Number(derivadoSeleccionado?.cantidad_derivada || 0),
        producido: Number(derivadoSeleccionado?.cantidad_derivada || 0),
        vendido: 0,
        animalesActuales: 0
      }
    : loteVentaIdActivo
      ? calcularDisponibleLote(loteVentaIdActivo, ventaProducto.producto_tipo)
      : { disponible: 0, producido: 0, vendido: 0, animalesActuales: 0 };

  const sobrepasaDisponible =
    cantidadVentaNum > 0 &&
    (cantidadVentaNum > dispVentaActual.disponible ||
      (!esVentaDerivado &&
        ventaProducto.producto_tipo === 'CARNE' &&
        cantAnimalesCarneNum > dispVentaActual.animalesActuales));

  const valorAPagar = sobrepasaDisponible ? 0 : cantidadVentaNum * precioVentaActual;
  const opcionesProdAnimal =
    PRODUCCIONES_POR_ANIMAL[nuevoLote.tipo_animal] || PRODUCCIONES_POR_ANIMAL.Bovinos;

  const totalesFacturaActual = calcularTotalesFacturaVenta(
    facturaVenta.items_factura,
    facturaVenta.iva_porcentaje
  );

  const itemsNavegacion = [
    { id: 'control_lotes', simbolo: '🐄', label: 'Control Diario y Lotes', visible: true },
    { id: 'ventas', simbolo: '💵', label: 'Ventas y Facturas', visible: !esTecnico },
    { id: 'inventario', simbolo: '📦', label: 'Inventario (Prod. y Mant.)', visible: true },
    { id: 'reportes', simbolo: '📈', label: 'Reportes por Lote', visible: true },
    { id: 'finanzas', simbolo: '💳', label: 'Compras, Gastos y Precios', visible: esAdmin },
    { id: 'configuracion', simbolo: '⚙️', label: 'Empresa y Personal', visible: esAdmin }
  ].filter((x) => x.visible);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 flex flex-col">
      <header className="bg-emerald-900 text-white px-4 py-3 shadow sticky top-0 z-40">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMenuMovilAbierto((prev) => !prev)}
              className="md:hidden px-3 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-sm font-bold"
              aria-label="Abrir o cerrar menú de navegación"
              aria-expanded={menuMovilAbierto}
            >
              {menuMovilAbierto ? '✕' : '☰'}
            </button>

            <button
              type="button"
              onClick={() => setSoloSimbolosNav((prev) => !prev)}
              title={soloSimbolosNav ? 'Mostrar nombres en el navegador' : 'Dejar solo símbolos en el navegador'}
              aria-label="Alternar solo símbolos en el navegador"
              className="px-2.5 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-emerald-100 text-xs font-bold"
            >
              {soloSimbolosNav ? 'Aa' : '❖'}
            </button>

            <div>
              <h1 className="text-base sm:text-lg font-bold tracking-tight">
                {datosEmpresa.razon_social || 'AgroControl Pro'}
              </h1>
              <p className="text-xs text-emerald-200">
                NIT: {datosEmpresa.nit} &bull; {nombreUsuario} ({rolUsuario})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-3 py-1 rounded-full text-xs font-semibold ${
                online ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'
              }`}
            >
              {online ? 'En línea' : 'Offline'}
            </span>

            <button
              type="button"
              onClick={handleSincronizarTodo}
              disabled={!online || sincronizando}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-xs font-semibold"
            >
              {sincronizando
                ? 'Sincronizando...'
                : `Sync${totalPendientes > 0 ? ` (${totalPendientes})` : ''}`}
            </button>

            {esAdmin && (
              <button
                type="button"
                onClick={() =>
                  exportarReporteContableExcel(
                    `Reporte_${String(usuario?.empresa_id || 'AgroControl').slice(0, 8)}`,
                    lotes,
                    movimientos,
                    seguimientos
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
              >
                Excel
              </button>
            )}

            <button
              type="button"
              onClick={cerrarSesion}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold"
            >
              Salir
            </button>
          </div>
        </div>

        <div
          aria-label="Acceso rápido por símbolos"
          className="max-w-7xl mx-auto mt-2.5 pt-2.5 border-t border-emerald-800 flex items-center justify-between gap-2 overflow-x-auto"
        >
          <div className="flex items-center gap-1.5">
            {itemsNavegacion.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setVistaActiva(item.id)}
                title={item.label}
                aria-label={item.label}
                className={`px-3 py-1.5 rounded-lg text-sm font-bold transition flex items-center gap-1.5 shrink-0 ${
                  vistaActiva === item.id
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-emerald-800/70 text-emerald-100 hover:bg-emerald-800'
                }`}
              >
                <span aria-hidden="true">{item.simbolo}</span>
                {!soloSimbolosNav && <span className="hidden lg:inline text-xs">{item.label}</span>}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSoloSimbolosNav((prev) => !prev)}
            className="text-xs text-emerald-200 hover:text-white font-semibold shrink-0"
          >
            {soloSimbolosNav ? 'Ver etiquetas' : 'Solo símbolos'}
          </button>
        </div>

        {menuMovilAbierto && (
          <nav
            aria-label="Menú fijo en celular"
            className="md:hidden mt-3 pt-3 border-t border-emerald-800 flex flex-col gap-1.5"
          >
            {itemsNavegacion.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setVistaActiva(item.id);
                  setMenuMovilAbierto(false);
                }}
                aria-label={item.label}
                className={`text-left px-3.5 py-2.5 rounded-lg text-sm font-semibold flex items-center gap-2.5 ${
                  vistaActiva === item.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-emerald-100 hover:bg-emerald-800'
                }`}
              >
                <span className="text-base" aria-hidden="true">
                  {item.simbolo}
                </span>
                {!soloSimbolosNav && <span>{item.label}</span>}
              </button>
            ))}
          </nav>
        )}
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto flex">
        <aside
          className={`hidden md:flex shrink-0 bg-white border-r border-slate-200 p-3 flex-col justify-between transition-all ${
            soloSimbolosNav ? 'w-20' : 'w-64'
          }`}
        >
          <div className="md:sticky md:top-28 space-y-3">
            <div className="flex items-center justify-between px-2">
              {!soloSimbolosNav && (
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Sectores
                </span>
              )}
              <button
                type="button"
                onClick={() => setSoloSimbolosNav((prev) => !prev)}
                title={soloSimbolosNav ? 'Expandir menú' : 'Esconder texto (solo símbolos)'}
                aria-label={soloSimbolosNav ? 'Expandir menú' : 'Esconder texto y dejar solo símbolos'}
                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold ml-auto"
              >
                {soloSimbolosNav ? '→' : '◀'}
              </button>
            </div>

            <nav aria-label="Navegador lateral fijo" className="space-y-1.5">
              {itemsNavegacion.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setVistaActiva(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  className={`w-full px-3 py-2.5 rounded-xl text-sm font-semibold transition flex items-center ${
                    soloSimbolosNav ? 'justify-center' : 'justify-start gap-2.5'
                  } ${
                    vistaActiva === item.id
                      ? 'bg-emerald-700 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-base" aria-hidden="true">
                    {item.simbolo}
                  </span>
                  {!soloSimbolosNav && <span className="truncate">{item.label}</span>}
                </button>
              ))}
            </nav>

            {!soloSimbolosNav && (
              <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                <p className="font-bold text-slate-800">{datosEmpresa.razon_social}</p>
                <p>NIT: {datosEmpresa.nit}</p>
                <p className="text-slate-500">{datosEmpresa.regimen_iva}</p>
              </div>
            )}
          </div>
        </aside>

        <main className="flex-1 p-4 sm:p-6 space-y-6 min-w-0">
          {errorFatal && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-center justify-between gap-3"
            >
              <span>{errorFatal}</span>
              <button
                type="button"
                onClick={() => setErrorFatal('')}
                className="text-red-700 font-bold px-2"
              >
                &times;
              </button>
            </div>
          )}

          {mensajeEstado && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-center justify-between gap-3"
            >
              <span>{mensajeEstado}</span>
              <button
                type="button"
                onClick={() => setMensajeEstado('')}
                aria-label="Cerrar aviso"
                className="text-emerald-800 hover:text-emerald-950 font-bold px-2"
              >
                &times;
              </button>
            </div>
          )}

          <section aria-label="Resumen general" className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs font-medium text-slate-500">Lotes Activos</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">{lotes.length}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs font-medium text-slate-500">Animales Actuales</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                {lotes.reduce(
                  (acc, l) => acc + Number(l.cantidad_actual ?? l.cantidad_inicial ?? 0),
                  0
                )}
              </p>
            </div>
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs font-medium text-slate-500">Ventas y Facturas</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">
                ${totalIngresosVentas.toLocaleString()}
              </p>
            </div>
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs font-medium text-slate-500">
                {esAdmin ? 'Balance Financiero' : 'Insumos Mantenimiento'}
              </p>
              <p
                className={`text-2xl font-bold mt-1 ${
                  esAdmin
                    ? balanceNeto >= 0
                      ? 'text-emerald-700'
                      : 'text-red-600'
                    : 'text-slate-900'
                }`}
              >
                {esAdmin
                  ? `$${balanceNeto.toLocaleString()}`
                  : inventarioMantenimiento.length}
              </p>
            </div>
          </section>

          {vistaActiva === 'control_lotes' && (
            <>
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={(e) => handleRegistrarSeguimiento(e, null)}
                  className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {esTecnico
                          ? 'Registro de Sanidad y Medicamento'
                          : 'Control Diario de Producción'}
                      </h2>
                      <p className="text-xs text-slate-500">
                        Cada registro suma al inventario producido disponible para venta.
                      </p>
                    </div>
                    <span className="text-xs bg-emerald-50 text-emerald-800 px-3 py-1 rounded-full font-semibold">
                      Inventario producido
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="seg-lote" className="block text-xs font-semibold text-slate-700 mb-1">
                        Lote
                      </label>
                      <select
                        id="seg-lote"
                        value={nuevoSeg.lote_id}
                        onChange={(e) => {
                          const idSel = e.target.value;
                          const loteSel = lotes.find((l) => l.id === idSel);
                          const ctrls = obtenerControlesDisponiblesLote(loteSel);
                          setNuevoSeg((prev) => ({
                            ...prev,
                            lote_id: idSel,
                            tipo_registro: ctrls[0]?.value || prev.tipo_registro
                          }));
                        }}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      >
                        <option value="">Seleccionar lote...</option>
                        {lotes.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.codigo} - {l.nombre} ({l.especie})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="seg-tipo" className="block text-xs font-semibold text-slate-700 mb-1">
                        Tipo de Control del Lote
                      </label>
                      <select
                        id="seg-tipo"
                        value={nuevoSeg.tipo_registro}
                        onChange={(e) =>
                          setNuevoSeg({ ...nuevoSeg, tipo_registro: e.target.value })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      >
                        {controlesLoteActivo.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {esFormularioSanidad ? (
                    <div>
                      <label htmlFor="seg-med" className="block text-xs font-semibold text-slate-700 mb-1">
                        Medicamento / Tratamiento Aplicado
                      </label>
                      <input
                        id="seg-med"
                        type="text"
                        required
                        value={nuevoSeg.observaciones}
                        onChange={(e) =>
                          setNuevoSeg({ ...nuevoSeg, observaciones: e.target.value })
                        }
                        placeholder="Ej. Aplicación de vacuna o desparasitante"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label htmlFor="seg-cant" className="block text-xs font-semibold text-slate-700 mb-1">
                            Cantidad (Kg/L/Und)
                          </label>
                          <input
                            id="seg-cant"
                            type="number"
                            step="any"
                            required
                            value={nuevoSeg.valor_principal}
                            onChange={(e) =>
                              setNuevoSeg({ ...nuevoSeg, valor_principal: e.target.value })
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="seg-alim" className="block text-xs font-semibold text-slate-700 mb-1">
                            Alimento (kg)
                          </label>
                          <input
                            id="seg-alim"
                            type="number"
                            step="any"
                            value={nuevoSeg.alimento_kg}
                            onChange={(e) =>
                              setNuevoSeg({ ...nuevoSeg, alimento_kg: e.target.value })
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="seg-ing" className="block text-xs font-semibold text-slate-700 mb-1">
                            + Ingreso / Nac.
                          </label>
                          <input
                            id="seg-ing"
                            type="number"
                            min="0"
                            value={nuevoSeg.ingresos_animales}
                            onChange={(e) =>
                              setNuevoSeg({ ...nuevoSeg, ingresos_animales: e.target.value })
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="seg-mort" className="block text-xs font-semibold text-slate-700 mb-1">
                            - Mortalidad
                          </label>
                          <input
                            id="seg-mort"
                            type="number"
                            min="0"
                            value={nuevoSeg.mortalidad}
                            onChange={(e) =>
                              setNuevoSeg({ ...nuevoSeg, mortalidad: e.target.value })
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="seg-obs" className="block text-xs font-semibold text-slate-700 mb-1">
                          Observaciones
                        </label>
                        <input
                          id="seg-obs"
                          type="text"
                          value={nuevoSeg.observaciones}
                          onChange={(e) =>
                            setNuevoSeg({ ...nuevoSeg, observaciones: e.target.value })
                          }
                          placeholder="Notas rápidas del control diario"
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg text-sm"
                  >
                    Guardar Control Diario
                  </button>
                </form>

                {esAdmin ? (
                  <form
                    onSubmit={handleCrearLote}
                    className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4"
                  >
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Crear Nuevo Lote</h2>
                      <p className="text-xs text-slate-500">
                        Define el animal, cantidad, origen y tipo de producción del lote.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-slate-100 rounded-xl px-3 py-2">
                        <label htmlFor="lote-codigo" className="block text-xs font-semibold text-slate-700">
                          Código del lote
                        </label>
                        <input
                          id="lote-codigo"
                          type="text"
                          required
                          placeholder="Ej. LOT-01"
                          value={nuevoLote.codigo}
                          onChange={(e) => setNuevoLote({ ...nuevoLote, codigo: e.target.value })}
                          className="w-full bg-transparent text-sm font-medium pt-0.5 focus:outline-none"
                        />
                      </div>

                      <div className="bg-slate-100 rounded-xl px-3 py-2">
                        <label htmlFor="lote-tipo" className="block text-xs font-semibold text-slate-700">
                          Tipo de animal
                        </label>
                        <select
                          id="lote-tipo"
                          value={nuevoLote.tipo_animal}
                          onChange={(e) => handleCambiarTipoAnimal(e.target.value)}
                          className="w-full bg-transparent text-sm font-medium pt-0.5 focus:outline-none"
                        >
                          <option value="Gallinas">Gallinas</option>
                          <option value="Bovinos">Bovinos</option>
                          <option value="Porcinos">Porcinos</option>
                          <option value="Ovinos_Caprinos">Ovinos / Caprinos</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-slate-100 rounded-xl px-3 py-2">
                        <label htmlFor="lote-cant" className="block text-xs font-semibold text-slate-700">
                          Cantidad de animales
                        </label>
                        <input
                          id="lote-cant"
                          type="number"
                          required
                          min="1"
                          placeholder="Ej. 120"
                          value={nuevoLote.cantidad_inicial}
                          onChange={(e) =>
                            setNuevoLote({ ...nuevoLote, cantidad_inicial: e.target.value })
                          }
                          className="w-full bg-transparent text-sm font-medium pt-0.5 focus:outline-none"
                        />
                      </div>

                      <div className="bg-slate-100 rounded-xl px-3 py-2">
                        <label htmlFor="lote-peso" className="block text-xs font-semibold text-slate-700">
                          Peso promedio del lote (kg)
                        </label>
                        <input
                          id="lote-peso"
                          type="number"
                          step="any"
                          min="0"
                          placeholder="Ej. 1.8 o 240"
                          value={nuevoLote.peso_promedio_kg}
                          onChange={(e) =>
                            setNuevoLote({ ...nuevoLote, peso_promedio_kg: e.target.value })
                          }
                          className="w-full bg-transparent text-sm font-medium pt-0.5 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="bg-slate-100 rounded-xl p-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        ¿Se compró el lote o se sacó de lotes ya existentes?
                      </p>
                      <div className="flex flex-wrap gap-4 text-xs font-medium">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="origen_lote"
                            checked={nuevoLote.origen_tipo === 'COMPRA'}
                            onChange={() =>
                              setNuevoLote({ ...nuevoLote, origen_tipo: 'COMPRA' })
                            }
                          />
                          Se compró el lote
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="radio"
                            name="origen_lote"
                            checked={nuevoLote.origen_tipo === 'LOTES_EXISTENTES'}
                            onChange={() =>
                              setNuevoLote({ ...nuevoLote, origen_tipo: 'LOTES_EXISTENTES' })
                            }
                          />
                          Se sacó de lotes existentes
                        </label>
                      </div>

                      {nuevoLote.origen_tipo === 'COMPRA' ? (
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="Precio de compra del lote ($)"
                          value={nuevoLote.costo_compra_total}
                          onChange={(e) =>
                            setNuevoLote({ ...nuevoLote, costo_compra_total: e.target.value })
                          }
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm"
                        />
                      ) : (
                        <div className="space-y-2">
                          {nuevoLote.extracciones.map((ext, idx) => (
                            <div key={idx} className="grid grid-cols-2 gap-2">
                              <select
                                value={ext.lote_origen_id}
                                onChange={(e) => {
                                  const copia = [...nuevoLote.extracciones];
                                  copia[idx] = { ...copia[idx], lote_origen_id: e.target.value };
                                  setNuevoLote({ ...nuevoLote, extracciones: copia });
                                }}
                                className="bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                              >
                                <option value="">Lote origen...</option>
                                {lotes.map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {l.codigo} ({l.cantidad_actual ?? l.cantidad_inicial} disp)
                                  </option>
                                ))}
                              </select>
                              <input
                                type="number"
                                min="1"
                                placeholder="Cantidad a sacar"
                                value={ext.cantidad}
                                onChange={(e) => {
                                  const copia = [...nuevoLote.extracciones];
                                  copia[idx] = { ...copia[idx], cantidad: e.target.value };
                                  setNuevoLote({ ...nuevoLote, extracciones: copia });
                                }}
                                className="bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-slate-100 rounded-xl p-3 space-y-1.5">
                      <p className="text-xs font-semibold text-slate-700">
                        ¿Qué producción puede dar este lote? ({nuevoLote.tipo_animal})
                      </p>
                      <div className="flex flex-wrap gap-3 text-xs">
                        {opcionesProdAnimal.map((op) => (
                          <label
                            key={op.value}
                            className="inline-flex items-center gap-1.5 font-medium cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={nuevoLote.producciones.includes(op.value)}
                              onChange={() => toggleProduccionLote(op.value)}
                            />
                            {op.label}
                          </label>
                        ))}
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 rounded-lg text-sm"
                    >
                      Crear Lote
                    </button>
                  </form>
                ) : (
                  <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 flex flex-col justify-center space-y-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {esTecnico ? 'Panel Técnico Veterinario' : 'Panel de Operario'}
                    </h2>
                    <p className="text-sm text-slate-600">
                      Registra el control diario aquí y usa los símbolos del navegador para abrir{' '}
                      <strong>Ventas y Facturas</strong>, <strong>Inventario</strong> o{' '}
                      <strong>Reportes por Lote</strong>.
                    </p>
                  </div>
                )}
              </section>

              <section className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Lotes Registrados</h2>
                    <p className="text-xs text-slate-500">
                      Toca cualquier lote para ver su gráfica de producción y ventas.
                    </p>
                  </div>
                </div>

                {lotes.length === 0 ? (
                  <p className="text-sm text-slate-500">No hay lotes registrados aún.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2.5 pr-4">Código</th>
                          <th className="py-2.5 pr-4">Nombre / Animal</th>
                          <th className="py-2.5 pr-4">Animales</th>
                          <th className="py-2.5 pr-4">Peso Prom.</th>
                          <th className="py-2.5">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {lotes.map((lote) => (
                          <tr
                            key={lote.id}
                            onClick={() => setLoteSeleccionadoId(lote.id)}
                            className="hover:bg-emerald-50/60 cursor-pointer transition"
                          >
                            <td className="py-3 pr-4 font-semibold text-emerald-900">{lote.codigo}</td>
                            <td className="py-3 pr-4">
                              {lote.nombre}{' '}
                              <span className="text-xs text-slate-500">({lote.especie})</span>
                            </td>
                            <td className="py-3 pr-4 font-medium">
                              {lote.cantidad_actual ?? lote.cantidad_inicial} /{' '}
                              {lote.cantidad_inicial}
                            </td>
                            <td className="py-3 pr-4">
                              {Number(lote.peso_promedio_kg || lote.peso_inicial_animal_kg || 0)} kg
                            </td>
                            <td className="py-3 space-x-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLoteSeleccionadoId(lote.id);
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                              >
                                Gráfica
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLoteFiltroReporteId(lote.id);
                                  setVistaActiva('reportes');
                                }}
                                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
                              >
                                Reportes
                              </button>
                              {esAdmin && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleEliminarLote(lote.id);
                                  }}
                                  className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                >
                                  Eliminar
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {vistaActiva === 'ventas' && !esTecnico && (
            <section className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-emerald-200 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div>
                  <h2 className="text-lg font-bold text-emerald-900">
                    Ventas Directas y Facturación
                  </h2>
                  <p className="text-xs text-slate-500">
                    Descuenta automáticamente del inventario disponible según los precios fijados por el administrador.
                  </p>
                </div>
                <span
                  className={`text-xs font-bold px-3 py-1.5 rounded-full ${
                    sobrepasaDisponible
                      ? 'bg-red-100 text-red-800'
                      : 'bg-emerald-100 text-emerald-900'
                  }`}
                >
                  Precio unitario: ${precioVentaActual.toLocaleString()} &bull; Total venta:{' '}
                  {sobrepasaDisponible ? 'BLOQUEADO ($0)' : `$${valorAPagar.toLocaleString()}`}
                </span>
              </div>

              <form onSubmit={handleVenderProducto} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="venta-prod-tipo" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tipo de Producto
                    </label>
                    <select
                      id="venta-prod-tipo"
                      value={ventaProducto.producto_tipo}
                      onChange={(e) =>
                        setVentaProducto({
                          ...ventaProducto,
                          producto_tipo: e.target.value,
                          cantidad_producto: '',
                          peso_final_kg: ''
                        })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-medium"
                    >
                      <option value="HUEVO">Huevos del Lote</option>
                      <option value="LECHE">Leche del Lote</option>
                      <option value="CARNE">Carne del Lote</option>
                      <option value="DERIVADO">Producto Derivado ({derivados.length})</option>
                    </select>
                  </div>

                  {esVentaDerivado ? (
                    <div>
                      <label htmlFor="venta-der" className="block text-xs font-semibold text-slate-700 mb-1">
                        Producto Derivado
                      </label>
                      <select
                        id="venta-der"
                        value={ventaProducto.derivado_id}
                        onChange={(e) =>
                          setVentaProducto({ ...ventaProducto, derivado_id: e.target.value })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      >
                        {derivados.length === 0 ? (
                          <option value="">Sin derivados creados</option>
                        ) : (
                          derivados.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.nombre_derivado} — Disp: {d.cantidad_derivada} {d.unidad} ($
                              {Number(d.precio_unitario || 0).toLocaleString()})
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="venta-lote" className="block text-xs font-semibold text-slate-700 mb-1">
                        Lote de Origen
                      </label>
                      <select
                        id="venta-lote"
                        value={ventaProducto.lote_id}
                        onChange={(e) =>
                          setVentaProducto({ ...ventaProducto, lote_id: e.target.value })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      >
                        <option value="">Seleccionar lote...</option>
                        {lotes.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.codigo} - {l.nombre} ({l.especie})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label htmlFor="venta-cant" className="block text-xs font-semibold text-slate-700 mb-1">
                      Cantidad (Disp: {dispVentaActual.disponible}
                      {esVentaDerivado && derivadoSeleccionado
                        ? ` ${derivadoSeleccionado.unidad}`
                        : ''}
                      )
                    </label>
                    <input
                      id="venta-cant"
                      type="number"
                      step="any"
                      min="0.01"
                      required
                      value={ventaProducto.cantidad_producto}
                      onChange={(e) =>
                        setVentaProducto({ ...ventaProducto, cantidad_producto: e.target.value })
                      }
                      placeholder="Ej. 30"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                {!esVentaDerivado && loteVentaIdActivo && (
                  <div className="bg-slate-50 rounded-xl p-3 text-xs text-slate-700 flex flex-wrap gap-4">
                    <span>
                      Producido: <strong>{dispVentaActual.producido}</strong>
                    </span>
                    <span>
                      Salida/Vendido: <strong>{dispVentaActual.vendido}</strong>
                    </span>
                    <span className="text-emerald-800 font-bold">
                      Disponible: {dispVentaActual.disponible}
                    </span>
                    <span>
                      Precios lote: L ${preciosLoteVenta.precio_leche.toLocaleString()} / H $
                      {preciosLoteVenta.precio_huevo.toLocaleString()} / C $
                      {preciosLoteVenta.precio_carne_kg.toLocaleString()}
                    </span>
                  </div>
                )}

                {!esVentaDerivado && ventaProducto.producto_tipo === 'CARNE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="venta-animales" className="block text-xs font-semibold text-slate-700 mb-1">
                        Animales a Descontar
                      </label>
                      <input
                        id="venta-animales"
                        type="number"
                        min="1"
                        value={ventaProducto.cantidad_animales}
                        onChange={(e) =>
                          setVentaProducto({
                            ...ventaProducto,
                            cantidad_animales: e.target.value
                          })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="venta-peso" className="block text-xs font-semibold text-slate-700 mb-1">
                        Peso Final (Kg)
                      </label>
                      <input
                        id="venta-peso"
                        type="number"
                        step="any"
                        min="0"
                        value={ventaProducto.peso_final_kg}
                        onChange={(e) =>
                          setVentaProducto({ ...ventaProducto, peso_final_kg: e.target.value })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="venta-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                    Observación o cliente de la venta
                  </label>
                  <input
                    id="venta-desc"
                    type="text"
                    value={ventaProducto.descripcion}
                    onChange={(e) =>
                      setVentaProducto({ ...ventaProducto, descripcion: e.target.value })
                    }
                    placeholder="Ej. Venta al detal en finca"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={sobrepasaDisponible}
                  className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white font-bold py-2.5 rounded-lg text-sm"
                >
                  {sobrepasaDisponible
                    ? 'Venta bloqueada (excede disponible)'
                    : `Confirmar Venta por $${valorAPagar.toLocaleString()}`}
                </button>
              </form>

              <form
                onSubmit={handleCrearFacturaVenta}
                className="pt-6 border-t border-slate-200 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Crear Factura para Cliente (Descuenta Inventario)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Elige productos del inventario disponible; el precio unitario se carga automáticamente.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      actualizarItemsFacturaVenta([
                        ...facturaVenta.items_factura,
                        {
                          origen_key: '',
                          producto: '',
                          producto_tipo: '',
                          lote_id: '',
                          derivado_id: '',
                          mantenimiento_id: '',
                          disponible_ref: null,
                          cantidad: '1',
                          precio_unitario: ''
                        }
                      ])
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                  >
                    + Agregar producto
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="fac-num" className="block text-xs font-semibold text-slate-700 mb-1">
                      N° Factura
                    </label>
                    <input
                      id="fac-num"
                      type="text"
                      required
                      value={facturaVenta.numero_factura}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, numero_factura: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="fac-cli" className="block text-xs font-semibold text-slate-700 mb-1">
                      Cliente / Razón Social
                    </label>
                    <input
                      id="fac-cli"
                      type="text"
                      required
                      placeholder="Nombre del cliente"
                      value={facturaVenta.cliente_nombre}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, cliente_nombre: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="fac-nit" className="block text-xs font-semibold text-slate-700 mb-1">
                      NIT / C.C. Cliente
                    </label>
                    <input
                      id="fac-nit"
                      type="text"
                      required
                      placeholder="Ej. 800.111.222-3"
                      value={facturaVenta.cliente_nit}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, cliente_nit: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="fac-fecha" className="block text-xs font-semibold text-slate-700 mb-1">
                      Fecha Expedición
                    </label>
                    <input
                      id="fac-fecha"
                      type="date"
                      value={facturaVenta.fecha}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, fecha: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="fac-forma" className="block text-xs font-semibold text-slate-700 mb-1">
                      Forma de Pago
                    </label>
                    <select
                      id="fac-forma"
                      value={facturaVenta.forma_pago}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, forma_pago: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="CONTADO">Contado</option>
                      <option value="CREDITO">Crédito</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="fac-medio" className="block text-xs font-semibold text-slate-700 mb-1">
                      Medio de Pago
                    </label>
                    <select
                      id="fac-medio"
                      value={facturaVenta.medio_pago}
                      onChange={(e) =>
                        setFacturaVenta({ ...facturaVenta, medio_pago: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="EFECTIVO">Efectivo</option>
                      <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                      <option value="TARJETA">Tarjeta Débito / Crédito</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="fac-iva" className="block text-xs font-semibold text-slate-700 mb-1">
                      IVA (%)
                    </label>
                    <input
                      id="fac-iva"
                      type="number"
                      min="0"
                      max="19"
                      step="any"
                      value={facturaVenta.iva_porcentaje}
                      onChange={(e) =>
                        actualizarItemsFacturaVenta(facturaVenta.items_factura, e.target.value)
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                  {facturaVenta.items_factura.map((item, idx) => {
                    const cantNum = Number(item.cantidad || 0);
                    const precioNum = Number(item.precio_unitario || 0);
                    const sub = cantNum * precioNum;
                    const excedeStock =
                      item.disponible_ref !== null &&
                      item.disponible_ref !== undefined &&
                      cantNum > Number(item.disponible_ref);

                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center bg-white p-2.5 rounded-lg border border-slate-200"
                      >
                        <select
                          value={item.origen_key || ''}
                          onChange={(e) => handleSeleccionarItemInventarioFactura(idx, e.target.value)}
                          className="sm:col-span-2 border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                        >
                          <option value="">Elegir de inventario disponible...</option>
                          {opcionesInventarioFactura.map((op) => (
                            <option key={op.key} value={op.key}>
                              {op.label}
                            </option>
                          ))}
                        </select>

                        <input
                          type="number"
                          step="any"
                          min="0.01"
                          required
                          placeholder="Cantidad"
                          value={item.cantidad}
                          onChange={(e) => {
                            const copia = [...facturaVenta.items_factura];
                            copia[idx] = { ...copia[idx], cantidad: e.target.value };
                            actualizarItemsFacturaVenta(copia);
                          }}
                          className={`border rounded-lg px-2.5 py-2 text-xs ${
                            excedeStock ? 'border-red-500 bg-red-50' : 'border-slate-300'
                          }`}
                        />

                        <input
                          type="number"
                          step="any"
                          min="0"
                          required
                          readOnly={Boolean(item.origen_key)}
                          placeholder="Precio ($)"
                          value={item.precio_unitario}
                          onChange={(e) => {
                            const copia = [...facturaVenta.items_factura];
                            copia[idx] = { ...copia[idx], precio_unitario: e.target.value };
                            actualizarItemsFacturaVenta(copia);
                          }}
                          className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-slate-50 font-semibold"
                        />

                        <div className="flex items-center justify-between text-xs font-semibold text-slate-700 px-1">
                          <span className={excedeStock ? 'text-red-600' : ''}>
                            {excedeStock
                              ? `Máx: ${item.disponible_ref}`
                              : `$${sub.toLocaleString()}`}
                          </span>
                          {facturaVenta.items_factura.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const copia = facturaVenta.items_factura.filter((_, i) => i !== idx);
                                actualizarItemsFacturaVenta(copia);
                              }}
                              className="text-red-600 font-bold"
                            >
                              Quitar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Subtotal: <strong>${totalesFacturaActual.subtotal.toLocaleString()}</strong>
                  </span>
                  <span>
                    IVA ({totalesFacturaActual.ivaPct}%):{' '}
                    <strong>${totalesFacturaActual.ivaMonto.toLocaleString()}</strong>
                  </span>
                  <span className="text-sm font-bold text-emerald-950">
                    Total Factura: ${totalesFacturaActual.total.toLocaleString()}
                  </span>
                </div>

                <button
                  type="submit"
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-lg text-sm"
                >
                  Emitir Factura, Descontar Inventario y Ver Documento
                </button>
              </form>

              <div className="pt-4 border-t border-slate-200 space-y-2">
                <h4 className="text-sm font-bold text-slate-900">Facturas Emitidas</h4>
                {movimientos.filter((m) => String(m.tipo || '').toUpperCase() === 'FACTURA')
                  .length === 0 ? (
                  <p className="text-xs text-slate-500">Aún no se han emitido facturas.</p>
                ) : (
                  <div className="divide-y">
                    {movimientos
                      .filter((m) => String(m.tipo || '').toUpperCase() === 'FACTURA')
                      .map((fac) => (
                        <div
                          key={fac.id}
                          className="py-2.5 flex items-center justify-between gap-3 text-sm"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">{fac.descripcion}</p>
                            <p className="text-xs text-slate-500">
                              Fecha: {fac.fecha} &bull; Total: $
                              {Number(fac.monto || 0).toLocaleString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => abrirDocumentoDeMovimiento(fac)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                          >
                            Ver Factura
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {vistaActiva === 'inventario' && (
            <section className="space-y-6">
              <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-emerald-200 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-emerald-900">
                    Inventario Producido (Lotes y Derivados)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Producción diaria menos ventas/facturas, más productos transformados o derivados.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {lotes.map((l) => {
                    const dispH = calcularDisponibleLote(l.id, 'HUEVO');
                    const dispL = calcularDisponibleLote(l.id, 'LECHE');
                    const dispC = calcularDisponibleLote(l.id, 'CARNE');
                    const pLote = obtenerPreciosDeLote(l.id);

                    return (
                      <div
                        key={l.id}
                        className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-1.5 text-xs"
                      >
                        <p className="font-bold text-sm text-slate-900">
                          {l.codigo} — {l.nombre} ({l.especie})
                        </p>
                        <p>
                          Huevos disp.: <strong>{dispH.disponible}</strong> und (Precio: $
                          {pLote.precio_huevo.toLocaleString()})
                        </p>
                        <p>
                          Leche disp.: <strong>{dispL.disponible}</strong> L (Precio: $
                          {pLote.precio_leche.toLocaleString()})
                        </p>
                        <p>
                          Carne disp.: <strong>{dispC.disponible}</strong> kg (Precio: $
                          {pLote.precio_carne_kg.toLocaleString()})
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Crear Producto Derivado (Queso, Yogur, Cortes)
                  </h3>
                  <form
                    onSubmit={handleCrearDerivado}
                    className="grid grid-cols-1 sm:grid-cols-5 gap-2.5"
                  >
                    <select
                      aria-label="Lote origen del derivado"
                      value={nuevoDerivado.lote_origen_id}
                      onChange={(e) =>
                        setNuevoDerivado({ ...nuevoDerivado, lote_origen_id: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                    >
                      <option value="">Lote origen...</option>
                      {lotes.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.codigo} - {l.nombre}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      placeholder="Nombre derivado"
                      value={nuevoDerivado.nombre_derivado}
                      onChange={(e) =>
                        setNuevoDerivado({ ...nuevoDerivado, nombre_derivado: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                    />
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      required
                      placeholder="Cantidad"
                      value={nuevoDerivado.cantidad_derivada}
                      onChange={(e) =>
                        setNuevoDerivado({ ...nuevoDerivado, cantidad_derivada: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                    />
                    <input
                      type="number"
                      step="any"
                      min="0"
                      required
                      placeholder="Precio unitario ($)"
                      value={nuevoDerivado.precio_unitario}
                      onChange={(e) =>
                        setNuevoDerivado({ ...nuevoDerivado, precio_unitario: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg px-3 py-2 text-xs"
                    >
                      + Guardar Derivado
                    </button>
                  </form>

                  {derivados.length > 0 && (
                    <div className="divide-y border rounded-xl px-3">
                      {derivados.map((d) => (
                        <div key={d.id} className="py-2 flex justify-between items-center text-xs">
                          <span>
                            <strong>{d.nombre_derivado}</strong> — Stock:{' '}
                            <strong>
                              {d.cantidad_derivada} {d.unidad}
                            </strong>
                          </span>
                          <span className="font-semibold text-emerald-800">
                            ${Number(d.precio_unitario || 0).toLocaleString()} / {d.unidad}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-amber-300 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-amber-950">
                    Inventario para Mantenimiento de la Granja
                  </h2>
                  <p className="text-xs text-slate-500">
                    Concentrados, medicamentos, desinfectantes, herramientas y materiales de mantenimiento.
                  </p>
                </div>

                <form
                  onSubmit={handleAgregarMantenimiento}
                  className="grid grid-cols-1 sm:grid-cols-5 gap-2.5"
                >
                  <input
                    type="text"
                    required
                    placeholder="Insumo (ej. Concentrado, Cal, Alambre)"
                    value={nuevoMantenimiento.nombre_insumo}
                    onChange={(e) =>
                      setNuevoMantenimiento({
                        ...nuevoMantenimiento,
                        nombre_insumo: e.target.value
                      })
                    }
                    className="sm:col-span-2 border border-slate-300 rounded-lg px-3 py-2 text-xs"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    placeholder="Cantidad"
                    value={nuevoMantenimiento.cantidad}
                    onChange={(e) =>
                      setNuevoMantenimiento({ ...nuevoMantenimiento, cantidad: e.target.value })
                    }
                    className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Costo unitario ($)"
                    value={nuevoMantenimiento.costo_unitario}
                    onChange={(e) =>
                      setNuevoMantenimiento({
                        ...nuevoMantenimiento,
                        costo_unitario: e.target.value
                      })
                    }
                    className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg px-3 py-2 text-xs"
                  >
                    + Agregar Insumo
                  </button>
                </form>

                {inventarioMantenimiento.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No hay insumos registrados en el inventario de mantenimiento.
                  </p>
                ) : (
                  <div className="divide-y border rounded-xl px-3">
                    {inventarioMantenimiento.map((m) => (
                      <div
                        key={m.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900">{m.nombre_insumo}</p>
                          <p className="text-slate-500">
                            Disponible:{' '}
                            <strong className="text-amber-900">
                              {m.cantidad_disponible} {m.unidad}
                            </strong>{' '}
                            &bull; Costo: ${Number(m.costo_unitario || 0).toLocaleString()} /{' '}
                            {m.unidad}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleConsumirMantenimiento(m, 1)}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white font-semibold"
                        >
                          Usar 1 {m.unidad}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {vistaActiva === 'reportes' && (
            <section className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Reportes Individuales por Lote
                  </h2>
                  <p className="text-xs text-slate-500">
                    Filtra por un lote específico para revisar o eliminar sus reportes individuales.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label htmlFor="filtro-lote-reporte" className="text-xs font-semibold text-slate-700">
                    Lote:
                  </label>
                  <select
                    id="filtro-lote-reporte"
                    value={loteFiltroReporteId}
                    onChange={(e) => setLoteFiltroReporteId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-semibold bg-white"
                  >
                    <option value="TODOS">Todos los lotes ({seguimientos.length})</option>
                    {lotes.map((l) => {
                      const cantL = seguimientos.filter((s) => s.lote_id === l.id).length;
                      return (
                        <option key={l.id} value={l.id}>
                          {l.codigo} - {l.nombre} ({cantL})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {loteFiltroReporteId !== 'TODOS' && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                  <div>
                    <strong>
                      {lotes.find((l) => l.id === loteFiltroReporteId)?.codigo || 'Lote'} —{' '}
                      {lotes.find((l) => l.id === loteFiltroReporteId)?.nombre || ''}
                    </strong>{' '}
                    &bull; Reportes en este lote: <strong>{seguimientosFiltradosReporte.length}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLoteSeleccionadoId(loteFiltroReporteId)}
                    className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                  >
                    Ver Gráfica del Lote
                  </button>
                </div>
              )}

              {seguimientosFiltradosReporte.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  No hay reportes registrados para la selección actual.
                </p>
              ) : (
                <div className="divide-y">
                  {seguimientosFiltradosReporte.map((s) => {
                    const loteMatch = lotes.find((l) => l.id === s.lote_id);
                    const etiquetaLote =
                      s.lote_codigo ||
                      loteMatch?.codigo ||
                      loteMatch?.nombre ||
                      s.lote_id ||
                      'Lote';
                    return (
                      <div
                        key={s.id}
                        className="py-3 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2"
                      >
                        <div>
                          <p className="text-sm font-medium text-slate-900">
                            {s.observaciones || `${s.tipo_registro}: ${s.valor_principal}`}
                          </p>
                          <p className="text-xs text-slate-500">
                            Lote: <strong>{etiquetaLote}</strong> &bull;{' '}
                            <strong>{s.tipo_registro}</strong>: <strong>{s.valor_principal}</strong>
                            {Number(s.alimento_kg || 0) > 0 && (
                              <> &bull; Alimento: {s.alimento_kg} kg</>
                            )}
                            {Number(s.ingresos_animales || 0) > 0 && (
                              <> &bull; +{s.ingresos_animales} ingreso</>
                            )}
                            {Number(s.mortalidad || 0) > 0 && (
                              <> &bull; -{s.mortalidad} baja</>
                            )}{' '}
                            &bull; Por: {s.autor_nombre || 'Equipo'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-slate-400">{s.fecha_registro}</span>
                          {esAdmin && (
                            <button
                              type="button"
                              onClick={() => handleEliminarRegistroLote(s)}
                              className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                            >
                              Eliminar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {vistaActiva === 'finanzas' && esAdmin && (
            <section className="space-y-6">
              <form
                onSubmit={handleGuardarPreciosLote}
                className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-3"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">Precios de Venta por Lote</h2>
                  <p className="text-xs text-slate-500">
                    Define el precio unitario que se usará al vender o facturar cada producto.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <select
                    aria-label="Seleccionar lote para precios"
                    value={lotePrecioId}
                    onChange={(e) => setLotePrecioId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm font-medium"
                  >
                    <option value="">Seleccionar lote...</option>
                    {lotes.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.codigo} - {l.nombre} ({l.especie})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Precio Leche ($/L)"
                    value={formPrecioLote.precio_leche}
                    onChange={(e) =>
                      setFormPrecioLote({ ...formPrecioLote, precio_leche: e.target.value })
                    }
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Precio Huevo ($/und)"
                    value={formPrecioLote.precio_huevo}
                    onChange={(e) =>
                      setFormPrecioLote({ ...formPrecioLote, precio_huevo: e.target.value })
                    }
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Precio Carne ($/kg)"
                    value={formPrecioLote.precio_carne_kg}
                    onChange={(e) =>
                      setFormPrecioLote({ ...formPrecioLote, precio_carne_kg: e.target.value })
                    }
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold px-4 py-2 rounded-lg text-sm"
                >
                  Guardar Precios del Lote
                </button>
              </form>

              <form
                onSubmit={handleRegistrarMovimiento}
                className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Registrar Compra o Gasto de Mantenimiento
                  </h2>
                  <p className="text-xs text-slate-500">
                    Registra compras de insumos o gastos operativos y súmalos al inventario de mantenimiento.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    aria-label="Tipo de movimiento"
                    value={nuevoMov.tipo}
                    onChange={(e) => setNuevoMov({ ...nuevoMov, tipo: e.target.value })}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="COMPRA">COMPRA</option>
                    <option value="GASTO">GASTO</option>
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Categoría"
                    value={nuevoMov.categoria}
                    onChange={(e) => setNuevoMov({ ...nuevoMov, categoria: e.target.value })}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <input
                    type="file"
                    aria-label="Adjuntar factura de compra"
                    accept="image/*,.pdf,.txt"
                    onChange={(e) => handleSeleccionarFacturaCompra(e.target.files?.[0] || null)}
                    className="text-xs text-slate-700"
                  />
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Insumos / Productos ({nuevoMov.items_factura.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        actualizarItemsFacturaCompra([
                          ...nuevoMov.items_factura,
                          { producto: '', cantidad: '1', precio_unitario: '' }
                        ])
                      }
                      className="text-xs font-bold text-emerald-700 hover:underline"
                    >
                      + Agregar ítem
                    </button>
                  </div>

                  {nuevoMov.items_factura.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        placeholder="Nombre del insumo"
                        value={item.producto}
                        onChange={(e) => {
                          const copia = [...nuevoMov.items_factura];
                          copia[idx] = { ...copia[idx], producto: e.target.value };
                          actualizarItemsFacturaCompra(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                      />
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="Cantidad"
                        value={item.cantidad}
                        onChange={(e) => {
                          const copia = [...nuevoMov.items_factura];
                          copia[idx] = { ...copia[idx], cantidad: e.target.value };
                          actualizarItemsFacturaCompra(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                      />
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="Precio unitario ($)"
                        value={item.precio_unitario}
                        onChange={(e) => {
                          const copia = [...nuevoMov.items_factura];
                          copia[idx] = { ...copia[idx], precio_unitario: e.target.value };
                          actualizarItemsFacturaCompra(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Descripción"
                    value={nuevoMov.descripcion}
                    onChange={(e) => setNuevoMov({ ...nuevoMov, descripcion: e.target.value })}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    step="any"
                    required
                    placeholder="Monto total ($)"
                    value={nuevoMov.monto}
                    onChange={(e) => setNuevoMov({ ...nuevoMov, monto: e.target.value })}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg text-sm"
                >
                  Guardar Movimiento
                </button>
              </form>

              <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Movimientos Contables</h2>
                {movimientos.length === 0 ? (
                  <p className="text-sm text-slate-500">No hay movimientos financieros aún.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2 pr-4">Fecha</th>
                          <th className="py-2 pr-4">Tipo</th>
                          <th className="py-2 pr-4">Descripción</th>
                          <th className="py-2 pr-4">Monto</th>
                          <th className="py-2">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {movimientos.map((m) => {
                          const esIngreso = ['VENTA', 'FACTURA'].includes(
                            String(m.tipo || '').toUpperCase()
                          );
                          return (
                            <tr key={m.id}>
                              <td className="py-2.5 pr-4">{m.fecha}</td>
                              <td className="py-2.5 pr-4 font-semibold">{m.tipo}</td>
                              <td className="py-2.5 pr-4">{m.descripcion}</td>
                              <td
                                className={`py-2.5 pr-4 font-semibold ${
                                  esIngreso ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {esIngreso ? '+' : '-'}${Number(m.monto || 0).toLocaleString()}
                              </td>
                              <td className="py-2.5 space-x-1.5">
                                {String(m.tipo || '').toUpperCase() === 'FACTURA' && (
                                  <button
                                    type="button"
                                    onClick={() => abrirDocumentoDeMovimiento(m)}
                                    className="px-2.5 py-1 rounded bg-emerald-700 text-white text-xs font-semibold"
                                  >
                                    Factura
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleEliminarMovimiento(m.id)}
                                  className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                >
                                  Eliminar
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {vistaActiva === 'configuracion' && esAdmin && (
            <section className="space-y-6">
              <form
                onSubmit={handleGuardarConfigEmpresa}
                className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Información Legal de la Empresa (Facturación Colombia)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Estos datos se toman de tu cuenta y aparecen en cada factura emitida.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="emp-razon" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nombre o Razón Social
                    </label>
                    <input
                      id="emp-razon"
                      type="text"
                      required
                      value={datosEmpresa.razon_social}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, razon_social: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-nit" className="block text-xs font-semibold text-slate-700 mb-1">
                      NIT
                    </label>
                    <input
                      id="emp-nit"
                      type="text"
                      required
                      value={datosEmpresa.nit}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, nit: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-dir" className="block text-xs font-semibold text-slate-700 mb-1">
                      Dirección y Ciudad/Departamento
                    </label>
                    <input
                      id="emp-dir"
                      type="text"
                      required
                      value={datosEmpresa.direccion}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, direccion: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-tel" className="block text-xs font-semibold text-slate-700 mb-1">
                      Teléfono / Contacto
                    </label>
                    <input
                      id="emp-tel"
                      type="text"
                      value={datosEmpresa.telefono}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, telefono: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-res" className="block text-xs font-semibold text-slate-700 mb-1">
                      Resolución / Numeración
                    </label>
                    <input
                      id="emp-res"
                      type="text"
                      value={datosEmpresa.resolucion_dian}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, resolucion_dian: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="emp-reg" className="block text-xs font-semibold text-slate-700 mb-1">
                      Calidad / Régimen IVA
                    </label>
                    <input
                      id="emp-reg"
                      type="text"
                      value={datosEmpresa.regimen_iva}
                      onChange={(e) =>
                        setDatosEmpresa({ ...datosEmpresa, regimen_iva: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold px-4 py-2 rounded-lg text-sm"
                >
                  Guardar Información de la Empresa
                </button>
              </form>

              <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Gestión de Personal, Cuentas y Eliminación
                    </h2>
                    <p className="text-xs text-slate-500">
                      Trabajadores existentes ({personalCuentas.length}), cuentas temporales y eliminación.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        cargarTrabajadoresServidor({ Authorization: `Bearer ${token}` })
                      }
                      className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
                    >
                      Actualizar lista
                    </button>
                    <button
                      type="button"
                      onClick={() => setMostrarModalTrabajador(true)}
                      className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                    >
                      + Nuevo Trabajador
                    </button>
                  </div>
                </div>

                {personalCuentas.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No hay trabajadores listados aún. Toca &ldquo;Actualizar lista&rdquo; o &ldquo;+ Nuevo Trabajador&rdquo;.
                  </p>
                ) : (
                  <div className="divide-y border rounded-xl px-3">
                    {personalCuentas.map((p, idx) => (
                      <div
                        key={p.id || p.email || idx}
                        className="py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900">
                            {p.nombre} {p.email ? `(${p.email})` : ''} — {p.rol}
                          </p>
                        </div>
                        {p.email !== usuario?.email && p.id !== usuario?.id && (
                          <button
                            type="button"
                            onClick={() => handleEliminarCuentaPersonal(p)}
                            className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold"
                          >
                            Eliminar Cuenta
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={handleCrearCuentaTemporal}
                  className="pt-3 border-t border-slate-200 space-y-3"
                >
                  <h3 className="text-sm font-bold text-slate-900">
                    Crear Cuenta Temporal (Días o Meses)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      required
                      placeholder="Nombre"
                      value={nuevaCuentaTemp.nombre}
                      onChange={(e) =>
                        setNuevaCuentaTemp({ ...nuevaCuentaTemp, nombre: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    />
                    <input
                      type="email"
                      required
                      placeholder="Correo"
                      value={nuevaCuentaTemp.email}
                      onChange={(e) =>
                        setNuevaCuentaTemp({ ...nuevaCuentaTemp, email: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    />
                    <select
                      aria-label="Rol de la cuenta temporal"
                      value={nuevaCuentaTemp.rol}
                      onChange={(e) =>
                        setNuevaCuentaTemp({ ...nuevaCuentaTemp, rol: e.target.value })
                      }
                      className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    >
                      <option value="OPERARIO">OPERARIO</option>
                      <option value="TECNICO">TECNICO</option>
                    </select>
                    <input
                      type="number"
                      min="1"
                      required
                      placeholder="Duración"
                      value={nuevaCuentaTemp.duracion_cantidad}
                      onChange={(e) =>
                        setNuevaCuentaTemp({
                          ...nuevaCuentaTemp,
                          duracion_cantidad: e.target.value
                        })
                      }
                      className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    />
                    <select
                      aria-label="Unidad de duración"
                      value={nuevaCuentaTemp.duracion_tipo}
                      onChange={(e) =>
                        setNuevaCuentaTemp({
                          ...nuevaCuentaTemp,
                          duracion_tipo: e.target.value
                        })
                      }
                      className="border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    >
                      <option value="DIAS">Días</option>
                      <option value="MESES">Meses</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold px-4 py-2 rounded-lg text-xs"
                  >
                    Crear Cuenta Temporal
                  </button>
                </form>

                {cuentasTemporales.length > 0 && (
                  <div className="divide-y border rounded-xl px-3">
                    {cuentasTemporales.map((c) => (
                      <div
                        key={c.id}
                        className="py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900">
                            {c.nombre} ({c.email}) — {c.rol}
                          </p>
                          <p className="text-slate-500">
                            {c.duracion_cantidad} {c.duracion_tipo.toLowerCase()} &bull; Vence:{' '}
                            {String(c.vence_en || '').slice(0, 10)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleEliminarCuentaTemporal(c.id)}
                          className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold"
                        >
                          Eliminar Cuenta
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleResetearDatosEmpresa}
                    className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                  >
                    Borrar Datos Operativos
                  </button>

                  <button
                    type="button"
                    onClick={handleEliminarEmpresaCompleta}
                    className="px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold"
                  >
                    Eliminar Empresa y Sus Cuentas por Completo
                  </button>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {facturaVisible && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-6 space-y-5 my-8 border border-slate-200">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  FACTURA DE VENTA
                </p>
                <h2 className="text-lg font-extrabold text-slate-900">
                  {facturaVisible.empresa?.razon_social}
                </h2>
                <p className="text-xs font-semibold text-slate-700">
                  NIT: {facturaVisible.empresa?.nit}
                </p>
                <p className="text-xs text-slate-500">{facturaVisible.empresa?.direccion}</p>
                {facturaVisible.empresa?.telefono && (
                  <p className="text-xs text-slate-500">Tel: {facturaVisible.empresa.telefono}</p>
                )}
                <p className="text-xs text-slate-500 mt-1">
                  {facturaVisible.empresa?.resolucion_dian} &bull;{' '}
                  {facturaVisible.empresa?.regimen_iva}
                </p>
              </div>

              <div className="text-right">
                <span className="inline-block px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold">
                  N° {facturaVisible.numero_factura}
                </span>
                <p className="text-xs text-slate-600 mt-2">
                  Fecha: <strong>{facturaVisible.fecha}</strong>
                </p>
                <p className="text-xs text-slate-600">
                  Pago: <strong>{facturaVisible.cliente?.forma_pago}</strong> (
                  {facturaVisible.cliente?.medio_pago})
                </p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 text-xs space-y-1">
              <p className="font-bold text-slate-800 uppercase">Datos del Cliente / Adquirente</p>
              <p>
                Cliente / Razón Social: <strong>{facturaVisible.cliente?.nombre}</strong>
              </p>
              <p>
                NIT / C.C.: <strong>{facturaVisible.cliente?.nit}</strong>
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-600 uppercase">
                    <th className="py-2 pr-3">Descripción / Producto</th>
                    <th className="py-2 px-2">Cant.</th>
                    <th className="py-2 px-2">Vr. Unitario</th>
                    <th className="py-2 pl-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(facturaVisible.items || []).map((it, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{it.producto}</td>
                      <td className="py-2 px-2">{it.cantidad}</td>
                      <td className="py-2 px-2">
                        ${Number(it.precio_unitario || 0).toLocaleString()}
                      </td>
                      <td className="py-2 pl-2 text-right font-semibold">
                        ${Number(it.subtotal || 0).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border-t pt-3 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <p className="text-xs text-slate-500 max-w-sm">
                Documento de venta generado por {facturaVisible.elaborado_por}. Para efectos
                tributarios oficiales ante la DIAN en Colombia, asegúrese de contar con numeración
                autorizada y validación de factura electrónica vigente.
              </p>
              <div className="text-right text-xs space-y-1">
                <p>
                  Subtotal: <strong>${Number(facturaVisible.subtotal || 0).toLocaleString()}</strong>
                </p>
                <p>
                  IVA ({facturaVisible.ivaPct || 0}%):{' '}
                  <strong>${Number(facturaVisible.ivaMonto || 0).toLocaleString()}</strong>
                </p>
                <p className="text-base font-extrabold text-emerald-900">
                  TOTAL: ${Number(facturaVisible.total || 0).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
              >
                Imprimir / Guardar PDF
              </button>
              <button
                type="button"
                onClick={() => setFacturaVisible(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {loteDetalle && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl p-6 space-y-4 my-8">
            <div className="flex items-start justify-between gap-4 border-b pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {loteDetalle.codigo} — {loteDetalle.nombre}
                </h2>
                <p className="text-xs text-slate-500">
                  {loteDetalle.especie} &bull; Animales:{' '}
                  <strong>{loteDetalle.cantidad_actual ?? loteDetalle.cantidad_inicial}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLoteSeleccionadoId(null)}
                aria-label="Cerrar gráfica del lote"
                className="text-slate-400 hover:text-slate-700 text-2xl leading-none"
              >
                &times;
              </button>
            </div>

            <GraficaLote registros={seguimientosLoteDetalle} ventas={ventasLoteDetalle} />
          </div>
        </div>
      )}

      {mostrarModalTrabajador && esAdmin && (
        <CrearTrabajadorModal
          onClose={() => setMostrarModalTrabajador(false)}
          onCreado={(trabajador) => {
            if (trabajador) {
              const lista = [trabajador, ...personalCuentas];
              setPersonalCuentas(lista);
              guardarSeguro('agro_personal_cuentas', JSON.stringify(lista));
            }
            setMensajeEstado(
              `Trabajador ${trabajador?.nombre || 'registrado'} (${trabajador?.rol || 'OPERARIO'}) creado.`
            );
          }}
        />
      )}
    </div>
  );
}
