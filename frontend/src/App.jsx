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

function analizarFacturaLocal(textoEntrada = '', nombreArchivo = '') {
  const combinado = `${nombreArchivo} ${textoEntrada}`.trim();
  const lower = combinado.toLowerCase();

  let tipoGasto = 'INSUMOS';
  if (lower.includes('concentrado') || lower.includes('alimento') || lower.includes('silo')) {
    tipoGasto = 'ALIMENTO';
  } else if (lower.includes('vacuna') || lower.includes('medic') || lower.includes('sanidad')) {
    tipoGasto = 'SANIDAD';
  } else if (lower.includes('lote') || lower.includes('ganado') || lower.includes('gallina')) {
    tipoGasto = 'COMPRA_LOTE';
  } else if (lower.includes('leche') || lower.includes('huevo') || lower.includes('carne')) {
    tipoGasto = 'COMPRA_PRODUCTO';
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

  const catalogo = [
    { clave: 'leche', nombre: 'Leche', unidad: 'L' },
    { clave: 'huevo', nombre: 'Huevos', unidad: 'und' },
    { clave: 'carne', nombre: 'Carne', unidad: 'kg' },
    { clave: 'concentrado', nombre: 'Concentrado', unidad: 'kg' },
    { clave: 'vacuna', nombre: 'Medicamento / Vacuna', unidad: 'und' },
    { clave: 'queso', nombre: 'Queso', unidad: 'kg' },
    { clave: 'yogur', nombre: 'Yogur', unidad: 'L' }
  ];

  const productos = [];
  for (const item of catalogo) {
    if (lower.includes(item.clave)) {
      const cantMatch = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:${item.clave}|${item.unidad})`, 'i').exec(combinado);
      productos.push({
        producto: item.nombre,
        cantidad: cantMatch ? Number(String(cantMatch[1]).replace(',', '.')) || 1 : 1,
        unidad: item.unidad,
        precio_unitario: 0
      });
    }
  }

  return {
    monto_detectado: montos.length > 0 ? Math.max(...montos) : 0,
    tipo_gasto: tipoGasto,
    productos_detectados: productos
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
      <p className="text-xs text-slate-500 py-6 text-center">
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
    <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">
          Carne vs. Producción vs. Vendido por Día (1 punto por fecha)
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
            Vendido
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
            <text x={c.x} y={c.yCarne - 8} textAnchor="middle" fontSize="9.5" fill="#b45309">
              C:{c.carne}
            </text>
            <text x={c.x} y={c.yProd - 18} textAnchor="middle" fontSize="9.5" fill="#065f46">
              P:{c.producido}
            </text>
            <text x={c.x} y={c.yVend + 13} textAnchor="middle" fontSize="9.5" fill="#1d4ed8">
              V:{c.vendido}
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

  const [online, setOnline] = useState(() => navigator.onLine);
  const [vistaActiva, setVistaActiva] = useState('control_lotes');
  const [loteSeleccionadoId, setLoteSeleccionadoId] = useState(null);
  const [mostrarModalTrabajador, setMostrarModalTrabajador] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [mensajeEstado, setMensajeEstado] = useState('');

  const [datosEmpresa, setDatosEmpresa] = useState(() => {
    try {
      const saved = JSON.parse(leerSeguro('agro_datos_empresa') || 'null');
      return (
        saved || {
          razon_social: 'AGROPECUARIA EL CAMPO S.A.S.',
          nit: '900.123.456-7',
          direccion: 'Vereda La Clara, Km 4, Antioquia, Colombia',
          telefono: '300 000 0000',
          resolucion_dian: 'Resolución DIAN No. 18764000000001 • Rango 1 al 10000',
          regimen_iva: 'Responsable de IVA - No retenedor'
        }
      );
    } catch {
      return {
        razon_social: 'AGROPECUARIA EL CAMPO S.A.S.',
        nit: '900.123.456-7',
        direccion: 'Antioquia, Colombia',
        telefono: '',
        resolucion_dian: 'Numeración autorizada DIAN',
        regimen_iva: 'Responsable de IVA'
      };
    }
  });

  const [facturaVisible, setFacturaVisible] = useState(null);

  const [lotes, setLotes] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [seguimientos, setSeguimientos] = useState([]);
  const [derivados, setDerivados] = useState(() => {
    try {
      const d = JSON.parse(leerSeguro('agro_derivados') || '[]');
      return Array.isArray(d) ? d : [];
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

  // Factura en el área de Ventas (ADMIN y OPERARIO)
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
        disponible_ref: null,
        cantidad: '1',
        precio_unitario: ''
      }
    ],
    monto: '',
    fecha: new Date().toISOString().slice(0, 10),
    archivo: null
  });

  // Compra / Gasto en el área Financiera (ADMIN)
  const [nuevoMov, setNuevoMov] = useState({
    lote_id: '',
    tipo: 'COMPRA',
    categoria: 'COMPRA_PRODUCTO',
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

  const handleGuardarDatosEmpresa = (e) => {
    e.preventDefault();
    if (!esAdmin) return;
    guardarSeguro('agro_datos_empresa', JSON.stringify(datosEmpresa));
    setMensajeEstado('Datos legales de la empresa emisora guardados correctamente.');
  };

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
    setMensajeEstado('');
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

  const cargarDatosServidor = useCallback(async () => {
    if (!token || !navigator.onLine) return;
    const headers = { Authorization: `Bearer ${token}` };

    try {
      const [resLotes, resSeg, resPrecios, resMov, resDerivados, resTemps] = await Promise.all([
        fetch(`${API_URL}/api/lotes`, { headers }),
        fetch(`${API_URL}/api/lotes/seguimientos`, { headers }),
        fetch(`${API_URL}/api/finanzas/precios`, { headers }),
        fetch(`${API_URL}/api/finanzas/movimientos`, { headers }),
        fetch(`${API_URL}/api/finanzas/derivados`, { headers }),
        fetch(`${API_URL}/api/finanzas/cuentas-temporales`, { headers })
      ]);

      if (resLotes.ok) {
        const dataLotes = await resLotes.json().catch(() => []);
        if (Array.isArray(dataLotes)) {
          setLotes(dataLotes);
          if (db.lotes) {
            await db.lotes.clear();
            await db.lotes.bulkPut(dataLotes);
          }
        }
      }

      if (resSeg.ok) {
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

      if (resPrecios.ok) {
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

      if (resMov.ok) {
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

      if (resDerivados.ok) {
        const dataDer = await resDerivados.json().catch(() => []);
        if (Array.isArray(dataDer)) {
          setDerivados(dataDer);
          guardarSeguro('agro_derivados', JSON.stringify(dataDer));
        }
      }

      if (resTemps.ok) {
        const dataTemps = await resTemps.json().catch(() => []);
        if (Array.isArray(dataTemps)) {
          setCuentasTemporales(dataTemps);
          guardarSeguro('agro_cuentas_temporales', JSON.stringify(dataTemps));
        }
      }
    } catch {
      setMensajeEstado('Sin conexión con el servidor; mostrando datos locales.');
    }
  }, [token]);

  useEffect(() => {
    if (!usuario) return;
    cargarDatosLocales();
    cargarDatosServidor();
  }, [usuario, cargarDatosLocales, cargarDatosServidor]);

  const handleLoginSuccess = (data) => {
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
    setMensajeEstado(`Bienvenido, ${usuarioSeguro.nombre} (${usuarioSeguro.rol})`);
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
    if (!esAdmin) {
      setMensajeEstado('Solo el administrador puede eliminar lotes o reportes.');
      return;
    }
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
      setMensajeEstado('Lote eliminado.');
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const handleEliminarRegistroLote = async (seg) => {
    if (!esAdmin) {
      setMensajeEstado('Solo el administrador tiene permiso para eliminar reportes.');
      return;
    }
    if (!seg?.id) return;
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
      setMensajeEstado('Reporte eliminado por el administrador.');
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
      setLoteSeleccionadoId(null);
      guardarSeguro('agro_derivados', '[]');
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
      setMensajeEstado(
        `Control diario guardado (${val} ${tipoFinal}). Ya está disponible en la pestaña Ventas.`
      );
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
      const ventasProd = movimientos.filter(
        (m) =>
          m.lote_id === loteId &&
          String(m.tipo || '').toUpperCase() === 'VENTA' &&
          String(m.producto_tipo || '').toUpperCase() === prodTipo
      );

      let vendidoEnFacturas = 0;
      for (const m of movimientos) {
        if (String(m.tipo || '').toUpperCase() !== 'FACTURA') continue;
        if (Array.isArray(m.items_factura)) {
          for (const it of m.items_factura) {
            if (
              it.lote_id === loteId &&
              String(it.producto_tipo || '').toUpperCase() === prodTipo
            ) {
              vendidoEnFacturas += Number(it.cantidad || 0);
            }
          }
        }
      }

      const vendido =
        ventasProd.reduce((a, m) => a + Number(m.cantidad_producto || 0), 0) +
        vendidoEnFacturas;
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
          label: `${l.codigo} • Huevos (Disp: ${dispHuevo.disponible} und • $${Number(pLote.precio_huevo || 0).toLocaleString()}/und)`,
          producto: `Huevos (${l.codigo})`,
          producto_tipo: 'HUEVO',
          lote_id: l.id,
          derivado_id: null,
          disponible: dispHuevo.disponible,
          precio_unitario: Number(pLote.precio_huevo || 0)
        });
      }

      const dispLeche = calcularDisponibleLote(l.id, 'LECHE');
      if (dispLeche.disponible > 0) {
        lista.push({
          key: `LOTE:${l.id}:LECHE`,
          label: `${l.codigo} • Leche (Disp: ${dispLeche.disponible} L • $${Number(pLote.precio_leche || 0).toLocaleString()}/L)`,
          producto: `Leche (${l.codigo})`,
          producto_tipo: 'LECHE',
          lote_id: l.id,
          derivado_id: null,
          disponible: dispLeche.disponible,
          precio_unitario: Number(pLote.precio_leche || 0)
        });
      }

      const dispCarne = calcularDisponibleLote(l.id, 'CARNE');
      if (dispCarne.disponible > 0) {
        lista.push({
          key: `LOTE:${l.id}:CARNE`,
          label: `${l.codigo} • Carne (Disp: ${dispCarne.disponible} kg • $${Number(pLote.precio_carne_kg || 0).toLocaleString()}/kg)`,
          producto: `Carne (${l.codigo})`,
          producto_tipo: 'CARNE',
          lote_id: l.id,
          derivado_id: null,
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
          disponible: dispD,
          precio_unitario: Number(d.precio_unitario || 0)
        });
      }
    }

    return lista;
  }, [lotes, derivados, calcularDisponibleLote, obtenerPreciosDeLote]);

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
        setMensajeEstado(`Venta de derivado registrada por $${montoDer.toLocaleString()}.`);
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
      setMensajeEstado(`Venta registrada por $${montoCalculado.toLocaleString()}.`);
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const actualizarItemsFacturaVenta = (itemsActualizados, ivaOverride = null) => {
    const subtotalCalculado = itemsActualizados.reduce((acc, item) => {
      const c = Number(item.cantidad || 0);
      const p = Number(item.precio_unitario || 0);
      return acc + c * p;
    }, 0);

    const ivaPct = Number(ivaOverride !== null ? ivaOverride : facturaVenta.iva_porcentaje || 0);
    const totalConIva = subtotalCalculado * (1 + Math.max(0, ivaPct) / 100);

    setFacturaVenta((prev) => ({
      ...prev,
      iva_porcentaje: ivaOverride !== null ? String(ivaOverride) : prev.iva_porcentaje,
      items_factura: itemsActualizados,
      monto: totalConIva > 0 ? String(Number(totalConIva.toFixed(2))) : ''
    }));
  };

  const handleSeleccionarItemInventario = (idx, origenKey) => {
    const copia = [...facturaVenta.items_factura];
    const encontrado = opcionesInventarioFactura.find((op) => op.key === origenKey);

    if (!encontrado) {
      copia[idx] = {
        ...copia[idx],
        origen_key: '',
        producto: '',
        producto_tipo: '',
        lote_id: '',
        derivado_id: '',
        disponible_ref: null,
        precio_unitario: ''
      };
    } else {
      copia[idx] = {
        ...copia[idx],
        origen_key: encontrado.key,
        producto: encontrado.producto,
        producto_tipo: encontrado.producto_tipo,
        lote_id: encontrado.lote_id || '',
        derivado_id: encontrado.derivado_id || '',
        disponible_ref: encontrado.disponible,
        cantidad: '1',
        precio_unitario: String(encontrado.precio_unitario)
      };
    }
    actualizarItemsFacturaVenta(copia);
  };

  const itemsFacturaConValidacion = useMemo(() => {
    return (facturaVenta.items_factura || []).map((it) => {
      const opActual = opcionesInventarioFactura.find((o) => o.key === it.origen_key);
      const disp = opActual ? opActual.disponible : it.disponible_ref;
      const cant = Number(it.cantidad || 0);
      const excede = disp !== null && disp !== undefined && cant > Number(disp);
      const subtotal = Math.max(0, cant) * Math.max(0, Number(it.precio_unitario || 0));
      return { ...it, disponible_actual: disp, excede, subtotal };
    });
  }, [facturaVenta.items_factura, opcionesInventarioFactura]);

  const facturaTieneStockExcedido = useMemo(
    () => itemsFacturaConValidacion.some((it) => it.excede),
    [itemsFacturaConValidacion]
  );

  const subtotalFacturaActual = useMemo(
    () => itemsFacturaConValidacion.reduce((acc, it) => acc + it.subtotal, 0),
    [itemsFacturaConValidacion]
  );

  const valorIvaFacturaActual = useMemo(() => {
    const pct = Math.max(0, Number(facturaVenta.iva_porcentaje || 0));
    return Number(((subtotalFacturaActual * pct) / 100).toFixed(2));
  }, [subtotalFacturaActual, facturaVenta.iva_porcentaje]);

  const totalFacturaActual = useMemo(
    () => Number((subtotalFacturaActual + valorIvaFacturaActual).toFixed(2)),
    [subtotalFacturaActual, valorIvaFacturaActual]
  );

  const handleCrearFacturaVenta = async (e) => {
    e.preventDefault();

    if (facturaTieneStockExcedido) {
      setMensajeEstado('Bloqueado: uno o más productos superan el stock disponible.');
      return;
    }

    const itemsLimpias = itemsFacturaConValidacion
      .map((it) => ({
        origen_key: it.origen_key || '',
        producto: String(it.producto || '').trim(),
        producto_tipo: it.producto_tipo || '',
        lote_id: it.lote_id || null,
        derivado_id: it.derivado_id || null,
        cantidad: Math.max(0, Number(it.cantidad || 0)),
        precio_unitario: Math.max(0, Number(it.precio_unitario || 0)),
        subtotal: Number(it.subtotal.toFixed(2))
      }))
      .filter((it) => it.producto && it.cantidad > 0);

    if (itemsLimpias.length === 0) {
      setMensajeEstado('Selecciona al menos un producto disponible del inventario.');
      return;
    }

    const clienteNombre = facturaVenta.cliente_nombre.trim() || 'Consumidor Final';
    const clienteNit = facturaVenta.cliente_nit.trim() || '222222222222';
    const consecutivo =
      facturaVenta.numero_factura.trim() ||
      `FV-${String(movimientos.filter((m) => m.tipo === 'FACTURA').length + 1).padStart(4, '0')}`;
    const ivaPct = Math.max(0, Number(facturaVenta.iva_porcentaje || 0));
    const subtotalFinal = itemsLimpias.reduce((acc, it) => acc + it.subtotal, 0);
    const ivaValor = Number(((subtotalFinal * ivaPct) / 100).toFixed(2));
    const montoFinal = Number((subtotalFinal + ivaValor).toFixed(2));

    const primerLoteId =
      facturaVenta.lote_id || itemsLimpias.find((i) => i.lote_id)?.lote_id || '';
    const loteObj = lotes.find((l) => l.id === primerLoteId);

    const descFinal = `Factura ${consecutivo} • ${clienteNombre} (${clienteNit}): ${itemsLimpias
      .map((i) => `${i.cantidad} ${i.producto}`)
      .join(', ')}`;

    const movId = uuidv4();
    const facturaCompleta = {
      id: movId,
      numero_factura: consecutivo,
      lote_id: primerLoteId || null,
      lote_codigo: loteObj?.codigo || '',
      lote_nombre: loteObj?.nombre || '',
      tipo: 'FACTURA',
      categoria: 'FACTURA_VENTA',
      cliente_nombre: clienteNombre,
      cliente_nit: clienteNit,
      forma_pago: facturaVenta.forma_pago,
      medio_pago: facturaVenta.medio_pago,
      iva_porcentaje: ivaPct,
      subtotal_factura: subtotalFinal,
      iva_valor: ivaValor,
      descripcion: descFinal,
      monto: montoFinal,
      fecha: facturaVenta.fecha,
      items_factura: itemsLimpias,
      empresa_emisora: datosEmpresa,
      autor_nombre: usuario?.nombre || usuario?.email || 'Equipo',
      pendiente_sync: !online
    };

    try {
      // Descuenta stock de derivados si aplica
      const descuentosDerivados = itemsLimpias.filter(
        (it) => it.producto_tipo === 'DERIVADO' && it.derivado_id
      );
      if (descuentosDerivados.length > 0) {
        const sigDerivados = derivados.map((d) => {
          const descItem = descuentosDerivados.find((x) => x.derivado_id === d.id);
          if (!descItem) return d;
          return {
            ...d,
            cantidad_derivada: Math.max(0, Number(d.cantidad_derivada || 0) - descItem.cantidad)
          };
        });
        setDerivados(sigDerivados);
        guardarSeguro('agro_derivados', JSON.stringify(sigDerivados));
      }

      if (online && token) {
        const fd = new FormData();
        fd.append('id', movId);
        if (primerLoteId) fd.append('lote_id', primerLoteId);
        fd.append('tipo', 'FACTURA');
        fd.append('categoria', 'FACTURA_VENTA');
        fd.append('descripcion', descFinal);
        fd.append('monto', String(montoFinal));
        fd.append('fecha', facturaVenta.fecha);
        fd.append('items_factura', JSON.stringify(itemsLimpias));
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
        setMovimientos((prev) =>
          prev.map((m) => (m.id === movId ? { ...m, ...facturaCompleta, pendiente_sync: false } : m))
        );
      } else {
        setMovimientos((prev) => [facturaCompleta, ...prev]);
        if (db.gastos) await db.gastos.put(facturaCompleta);
      }

      const siguienteNum = Number(String(consecutivo).replace(/\D/g, '') || 1) + 1;
      setFacturaVenta({
        numero_factura: `FV-${String(siguienteNum).padStart(4, '0')}`,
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
            disponible_ref: null,
            cantidad: '1',
            precio_unitario: ''
          }
        ],
        monto: '',
        fecha: new Date().toISOString().slice(0, 10),
        archivo: null
      });
      setFacturaVisible(facturaCompleta);
      setMensajeEstado(`Factura ${consecutivo} emitida por $${montoFinal.toLocaleString()}.`);
    } catch (err) {
      setMensajeEstado(err.message);
    }
  };

  const actualizarItemsFactura = (itemsActualizados) => {
    const totalCalculado = itemsActualizados.reduce((acc, item) => {
      const c = Number(item.cantidad || 0);
      const p = Number(item.precio_unitario || 0);
      return acc + c * p;
    }, 0);

    const resumenItems = itemsActualizados
      .filter((i) => String(i.producto || '').trim())
      .map((i) => `${Number(i.cantidad || 0)} x ${String(i.producto).trim()}`)
      .join(', ');

    setNuevoMov((prev) => ({
      ...prev,
      items_factura: itemsActualizados,
      monto: totalCalculado > 0 ? String(Number(totalCalculado.toFixed(2))) : prev.monto,
      descripcion: resumenItems ? `Factura: ${resumenItems}` : prev.descripcion
    }));
  };

  const handleSeleccionarFactura = async (archivo) => {
    if (!archivo) return;
    let textoOcr = nuevoMov.texto_factura_ocr || '';

    try {
      if (archivo.type.startsWith('image/') && typeof window !== 'undefined' && window.Tesseract) {
        const ocrRes = await window.Tesseract.recognize(archivo, 'spa+eng');
        textoOcr = ocrRes?.data?.text || textoOcr;
      } else if (archivo.type === 'text/plain' && archivo.text) {
        textoOcr = await archivo.text();
      }
    } catch {
      // Continúa con detección local
    }

    let detectado = analizarFacturaLocal(textoOcr, archivo.name);

    if (online && token) {
      try {
        const fd = new FormData();
        fd.append('factura', archivo);
        fd.append('texto_ocr', textoOcr);
        fd.append('nombre_archivo', archivo.name);
        const res = await fetch(`${API_URL}/api/finanzas/analizar-factura`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd
        });
        if (res.ok) {
          const data = await res.json();
          detectado = { ...detectado, ...data };
        }
      } catch {
        // Usa detección local
      }
    }

    const prodsLista = Array.isArray(detectado.productos_detectados)
      ? detectado.productos_detectados
      : [];

    const itemsDesdeFactura =
      prodsLista.length > 0
        ? prodsLista.map((p) => ({
            producto: `${p.producto} (${p.unidad})`,
            cantidad: String(p.cantidad || 1),
            precio_unitario: String(p.precio_unitario || '')
          }))
        : nuevoMov.items_factura;

    setNuevoMov((prev) => ({
      ...prev,
      archivo,
      texto_factura_ocr: textoOcr,
      categoria: detectado.tipo_gasto || prev.categoria,
      monto:
        Number(detectado.monto_detectado || 0) > 0
          ? String(detectado.monto_detectado)
          : prev.monto,
      productos_detectados: prodsLista,
      items_factura: itemsDesdeFactura,
      descripcion:
        prev.descripcion ||
        (prodsLista.length > 0
          ? `Factura ${archivo.name}: ${prodsLista
              .map((p) => `${p.cantidad} ${p.unidad} ${p.producto}`)
              .join(', ')}`
          : `Factura ${archivo.name}`)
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
          (Math.max(0, Number(it.cantidad || 0)) * Math.max(0, Number(it.precio_unitario || 0))).toFixed(2)
        )
      }))
      .filter((it) => it.producto);

    const sumaItems = itemsLimpias.reduce((acc, it) => acc + it.subtotal, 0);
    const montoNum = sumaItems > 0 ? Number(sumaItems.toFixed(2)) : Number(nuevoMov.monto || 0);
    const cantAnimales = Math.max(0, Number(nuevoMov.cantidad_animales || 0));
    const pesoFinal = Number(nuevoMov.peso_final_kg || 0);
    const tipoNorm = String(nuevoMov.tipo || 'COMPRA').toUpperCase();
    const movId = uuidv4();

    const descFinal =
      nuevoMov.descripcion.trim() ||
      (itemsLimpias.length > 0
        ? `Factura con ${itemsLimpias.length} producto(s): ${itemsLimpias
            .map((i) => `${i.cantidad} ${i.producto}`)
            .join(', ')}`
        : 'Movimiento financiero');

    try {
      if (online && token) {
        const formData = new FormData();
        formData.append('id', movId);
        formData.append('lote_id', nuevoMov.lote_id);
        formData.append('tipo', tipoNorm);
        formData.append('categoria', nuevoMov.categoria);
        formData.append('descripcion', descFinal);
        formData.append('cantidad_animales', String(cantAnimales));
        formData.append('peso_final_kg', String(pesoFinal));
        formData.append('monto', String(montoNum));
        formData.append('fecha', nuevoMov.fecha);
        formData.append('productos_detectados', JSON.stringify(nuevoMov.productos_detectados || []));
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
          cantidad_animales: cantAnimales,
          peso_final_kg: pesoFinal,
          monto: montoNum,
          fecha: nuevoMov.fecha,
          items_factura: itemsLimpias,
          nombre_archivo: nuevoMov.archivo ? nuevoMov.archivo.name : null,
          pendiente_sync: true
        };
        setMovimientos((prev) => [movOffline, ...prev]);
        if (db.gastos) await db.gastos.put(movOffline);
      }

      setNuevoMov({
        lote_id: '',
        tipo: 'COMPRA',
        categoria: 'COMPRA_PRODUCTO',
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
      setMensajeEstado('Factura con productos guardada en el área financiera.');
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
          setMensajeEstado(`Producto derivado "${nombreDer}" creado y disponible en Ventas.`);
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
      setMensajeEstado(`Producto derivado "${nombreDer}" creado y disponible en Ventas.`);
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

  const facturasEmitidas = movimientos.filter(
    (m) => String(m.tipo || '').toUpperCase() === 'FACTURA'
  );

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #documento-factura-imprimible, #documento-factura-imprimible * { visibility: visible; }
          #documento-factura-imprimible {
            position: fixed;
            left: 0;
            top: 0;
            width: 100%;
            box-shadow: none !important;
            border: none !important;
          }
          .no-print { display: none !important; }
        }
      `}</style>

      <header className="bg-emerald-900 text-white px-4 py-3 shadow">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight">AgroControl Pro</h1>
            <p className="text-xs text-emerald-200">
              {nombreUsuario} &bull; Rol: <span className="font-semibold">{rolUsuario}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                online ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'
              }`}
            >
              {online ? 'En línea' : 'Modo Offline'}
            </span>

            <button
              type="button"
              onClick={handleSincronizarTodo}
              disabled={!online || sincronizando}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-xs font-semibold"
            >
              {sincronizando
                ? 'Sincronizando...'
                : `Sincronizar${totalPendientes > 0 ? ` (${totalPendientes})` : ''}`}
            </button>

            {!esTecnico && (
              <button
                type="button"
                onClick={() => setVistaActiva('ventas')}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
              >
                Ir a Ventas y Facturas
              </button>
            )}

            {esAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setMostrarModalTrabajador(true)}
                  className="px-3 py-1.5 rounded-lg bg-white text-emerald-900 hover:bg-emerald-50 text-xs font-semibold"
                >
                  Equipo y Claves
                </button>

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
                  Descargar Excel
                </button>

                <button
                  type="button"
                  onClick={handleResetearDatosEmpresa}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                >
                  Borrar Todo
                </button>
              </>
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
      </header>

      <nav className="bg-white border-b border-slate-200 px-4">
        <div className="max-w-6xl mx-auto flex flex-wrap gap-5 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setVistaActiva('control_lotes')}
            className={`py-3 border-b-2 ${
              vistaActiva === 'control_lotes'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            1. Control Diario y Lotes
          </button>

          {!esTecnico && (
            <button
              type="button"
              onClick={() => setVistaActiva('ventas')}
              className={`py-3 border-b-2 ${
                vistaActiva === 'ventas'
                  ? 'border-emerald-700 text-emerald-800'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              2. Ventas y Facturas
            </button>
          )}

          <button
            type="button"
            onClick={() => setVistaActiva('derivados')}
            className={`py-3 border-b-2 ${
              vistaActiva === 'derivados'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            3. Productos Derivados ({derivados.length})
          </button>

          <button
            type="button"
            onClick={() => setVistaActiva('reportes')}
            className={`py-3 border-b-2 ${
              vistaActiva === 'reportes'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            4. Reportes y Gráficas
          </button>

          {esAdmin && (
            <>
              <button
                type="button"
                onClick={() => setVistaActiva('finanzas')}
                className={`py-3 border-b-2 ${
                  vistaActiva === 'finanzas'
                    ? 'border-emerald-700 text-emerald-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                5. Compras, Gastos y Precios
              </button>
              <button
                type="button"
                onClick={() => setVistaActiva('temporales')}
                className={`py-3 border-b-2 ${
                  vistaActiva === 'temporales'
                    ? 'border-emerald-700 text-emerald-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                6. Cuentas Temporales ({cuentasTemporales.length})
              </button>
            </>
          )}
        </div>
      </nav>

      <main className="max-w-6xl mx-auto p-4 space-y-6">
        {mensajeEstado && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-center justify-between">
            <span>{mensajeEstado}</span>
            <button
              type="button"
              onClick={() => setMensajeEstado('')}
              className="text-emerald-700 font-bold ml-4"
            >
              &times;
            </button>
          </div>
        )}

        <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500">Lotes Activos</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{lotes.length}</p>
          </div>
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500">Animales Actuales</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">
              {lotes.reduce(
                (acc, l) => acc + Number(l.cantidad_actual ?? l.cantidad_inicial ?? 0),
                0
              )}
            </p>
          </div>
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500">Ingresos por Ventas</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">
              ${totalIngresosVentas.toLocaleString()}
            </p>
          </div>
          {esAdmin ? (
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs text-slate-500">Balance Financiero</p>
              <p
                className={`text-2xl font-bold mt-1 ${
                  balanceNeto >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                ${balanceNeto.toLocaleString()}
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
              <p className="text-xs text-slate-500">Derivados Disponibles</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">{derivados.length}</p>
            </div>
          )}
        </section>

        {/* PESTAÑA 1: CONTROL DIARIO Y CREACIÓN DE LOTE */}
        {vistaActiva === 'control_lotes' && (
          <>
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={(e) => handleRegistrarSeguimiento(e, null)}
                className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-800">
                    {esTecnico
                      ? 'Registro de Sanidad y Medicamento'
                      : 'Control Diario de Producción'}
                  </h2>
                  <span className="text-[11px] bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded-full font-semibold">
                    Suma directo al stock de venta
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Lote</label>
                    <select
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
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Tipo de Control del Lote
                    </label>
                    <select
                      value={nuevoSeg.tipo_registro}
                      onChange={(e) => setNuevoSeg({ ...nuevoSeg, tipo_registro: e.target.value })}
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
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Medicamento / Tratamiento Aplicado
                    </label>
                    <input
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
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Cantidad (Kg/L/Und)
                        </label>
                        <input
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
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Alimento (kg)
                        </label>
                        <input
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
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          + Ingreso / Nac.
                        </label>
                        <input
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
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          - Mortalidad
                        </label>
                        <input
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

                    <input
                      type="text"
                      value={nuevoSeg.observaciones}
                      onChange={(e) =>
                        setNuevoSeg({ ...nuevoSeg, observaciones: e.target.value })
                      }
                      placeholder="Observaciones del control diario"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </>
                )}

                <button
                  type="submit"
                  className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2 rounded-lg text-sm"
                >
                  Guardar Control Diario
                </button>
              </form>

              {esAdmin ? (
                <form
                  onSubmit={handleCrearLote}
                  className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
                >
                  <h2 className="text-base font-bold text-slate-800">Crear Nuevo Lote</h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-100 rounded-xl px-3 py-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Código del lote
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Ej. LOT-01"
                        value={nuevoLote.codigo}
                        onChange={(e) => setNuevoLote({ ...nuevoLote, codigo: e.target.value })}
                        className="w-full bg-transparent text-sm font-medium focus:outline-none"
                      />
                    </div>

                    <div className="bg-slate-100 rounded-xl px-3 py-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Tipo de animal
                      </label>
                      <select
                        value={nuevoLote.tipo_animal}
                        onChange={(e) => handleCambiarTipoAnimal(e.target.value)}
                        className="w-full bg-transparent text-sm font-medium focus:outline-none"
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
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Cantidad de animales
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        placeholder="Cantidad de animales"
                        value={nuevoLote.cantidad_inicial}
                        onChange={(e) =>
                          setNuevoLote({ ...nuevoLote, cantidad_inicial: e.target.value })
                        }
                        className="w-full bg-transparent text-sm font-medium focus:outline-none"
                      />
                    </div>

                    <div className="bg-slate-100 rounded-xl px-3 py-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Peso promedio del lote (kg)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="Ej. 1.8 o 240"
                        value={nuevoLote.peso_promedio_kg}
                        onChange={(e) =>
                          setNuevoLote({ ...nuevoLote, peso_promedio_kg: e.target.value })
                        }
                        className="w-full bg-transparent text-sm font-medium focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="bg-slate-100 rounded-xl p-3 space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      ¿Se compró el lote o se sacó de lotes ya existentes?
                    </label>
                    <div className="flex flex-wrap gap-4 text-xs font-medium">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="origen_lote"
                          checked={nuevoLote.origen_tipo === 'COMPRA'}
                          onChange={() => setNuevoLote({ ...nuevoLote, origen_tipo: 'COMPRA' })}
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
                        Se sacó de uno o varios lotes existentes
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
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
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
                              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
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
                              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            setNuevoLote((prev) => ({
                              ...prev,
                              extracciones: [...prev.extracciones, { lote_origen_id: '', cantidad: '' }]
                            }))
                          }
                          className="text-xs font-semibold text-emerald-700 hover:underline"
                        >
                          + Agregar otro lote origen
                        </button>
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
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2 rounded-lg text-sm"
                  >
                    Crear Lote
                  </button>
                </form>
              ) : (
                <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 flex flex-col justify-center">
                  <h2 className="text-base font-bold text-slate-800 mb-1">
                    {esTecnico ? 'Panel Técnico Veterinario' : 'Panel de Operario'}
                  </h2>
                  <p className="text-sm text-slate-600">
                    Registra aquí la producción diaria del lote y luego pasa a la pestaña{' '}
                    <strong>2. Ventas y Facturas</strong> para vender productos o crear facturas.
                  </p>
                </div>
              )}
            </section>

            <section className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold text-slate-800">Lotes Registrados</h2>
                {!esTecnico && (
                  <button
                    type="button"
                    onClick={() => setVistaActiva('ventas')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                  >
                    Ir a Ventas y Facturas
                  </button>
                )}
              </div>

              {lotes.length === 0 ? (
                <p className="text-sm text-slate-500">No hay lotes registrados aún.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="border-b text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-4">Código</th>
                        <th className="py-2 pr-4">Nombre / Animal</th>
                        <th className="py-2 pr-4">Animales</th>
                        <th className="py-2 pr-4">Peso Prom.</th>
                        <th className="py-2">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {lotes.map((lote) => (
                        <tr
                          key={lote.id}
                          onClick={() => setLoteSeleccionadoId(lote.id)}
                          className="hover:bg-emerald-50/60 cursor-pointer transition"
                        >
                          <td className="py-2.5 pr-4 font-semibold text-emerald-900">
                            {lote.codigo}
                          </td>
                          <td className="py-2.5 pr-4">
                            {lote.nombre}{' '}
                            <span className="text-xs text-slate-500">({lote.especie})</span>
                          </td>
                          <td className="py-2.5 pr-4 font-medium">
                            {lote.cantidad_actual ?? lote.cantidad_inicial} /{' '}
                            {lote.cantidad_inicial}
                          </td>
                          <td className="py-2.5 pr-4">
                            {Number(lote.peso_promedio_kg || lote.peso_inicial_animal_kg || 0)} kg
                          </td>
                          <td className="py-2.5 space-x-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setLoteSeleccionadoId(lote.id);
                              }}
                              className="px-2.5 py-1 rounded bg-emerald-700 text-white text-xs font-semibold"
                            >
                              Ver gráfica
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

        {/* PESTAÑA 2: VENTAS Y FACTURAS (OPERARIO Y ADMIN) */}
        {vistaActiva === 'ventas' && !esTecnico && (
          <section className="bg-white rounded-2xl p-6 shadow-sm border border-emerald-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-bold text-emerald-900">
                  Módulo de Ventas y Creación de Facturas
                </h2>
                <p className="text-xs text-slate-500">
                  Vende productos de lotes o derivados, y crea facturas con inventario y precios del administrador.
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
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Tipo de Producto a Vender
                  </label>
                  <select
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
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Producto Derivado
                    </label>
                    <select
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
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Lote de Origen
                    </label>
                    <select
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
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Cantidad a Vender (Disp: {dispVentaActual.disponible}
                    {esVentaDerivado && derivadoSeleccionado
                      ? ` ${derivadoSeleccionado.unidad}`
                      : ''}
                    )
                  </label>
                  <input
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
                    Producido en control diario: <strong>{dispVentaActual.producido}</strong>
                  </span>
                  <span>
                    Ya vendido: <strong>{dispVentaActual.vendido}</strong>
                  </span>
                  <span className="text-emerald-800 font-bold">
                    Disponible para venta: {dispVentaActual.disponible}
                  </span>
                  <span>
                    Precio en lote: L ${preciosLoteVenta.precio_leche.toLocaleString()} / H $
                    {preciosLoteVenta.precio_huevo.toLocaleString()} / C $
                    {preciosLoteVenta.precio_carne_kg.toLocaleString()}
                  </span>
                </div>
              )}

              {!esVentaDerivado && ventaProducto.producto_tipo === 'CARNE' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Animales a Descontar del Lote
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={ventaProducto.cantidad_animales}
                      onChange={(e) =>
                        setVentaProducto({ ...ventaProducto, cantidad_animales: e.target.value })
                      }
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Peso Final Registrado (Kg)
                    </label>
                    <input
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

              {sobrepasaDisponible && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 text-xs font-semibold">
                  Cantidad bloqueada: supera lo disponible ({dispVentaActual.disponible}).
                </div>
              )}

              <input
                type="text"
                value={ventaProducto.descripcion}
                onChange={(e) =>
                  setVentaProducto({ ...ventaProducto, descripcion: e.target.value })
                }
                placeholder="Observación o cliente de la venta"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />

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

            {/* Crear Factura de Venta (Múltiples Productos conectados a Inventario y Precios del Admin) */}
            <form
              onSubmit={handleCrearFacturaVenta}
              className="mt-6 pt-6 border-t border-slate-200 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Crear Factura de Venta (Múltiples Productos)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Selecciona productos de tu inventario disponible; toma el precio configurado por el administrador y valida stock.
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
                        disponible_ref: null,
                        cantidad: '1',
                        precio_unitario: ''
                      }
                    ])
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  + Agregar otro producto
                </button>
              </div>

              {/* Datos del cliente en Colombia */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    No. Factura
                  </label>
                  <input
                    type="text"
                    required
                    value={facturaVenta.numero_factura}
                    onChange={(e) =>
                      setFacturaVenta({ ...facturaVenta, numero_factura: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Cliente / Razón Social
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Nombre o empresa del cliente"
                    value={facturaVenta.cliente_nombre}
                    onChange={(e) =>
                      setFacturaVenta({ ...facturaVenta, cliente_nombre: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    NIT / Cédula Cliente
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. 900.456.789-1 o CC"
                    value={facturaVenta.cliente_nit}
                    onChange={(e) =>
                      setFacturaVenta({ ...facturaVenta, cliente_nit: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Fecha de Emisión
                  </label>
                  <input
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
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Forma de Pago
                  </label>
                  <select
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
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Medio de Pago (DIAN)
                  </label>
                  <select
                    value={facturaVenta.medio_pago}
                    onChange={(e) =>
                      setFacturaVenta({ ...facturaVenta, medio_pago: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="TRANSFERENCIA">Transferencia / Nequi / Bancolombia</option>
                    <option value="TARJETA">Tarjeta Débito / Crédito</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tarifa IVA (%)
                  </label>
                  <select
                    value={facturaVenta.iva_porcentaje}
                    onChange={(e) =>
                      actualizarItemsFacturaVenta(facturaVenta.items_factura, e.target.value)
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="0">0% (Exento / Excluido)</option>
                    <option value="5">5% (Bienes agropecuarios)</option>
                    <option value="19">19% (Tarifa general)</option>
                  </select>
                </div>
              </div>

              {/* Ítems desde Inventario Disponible */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                {opcionesInventarioFactura.length === 0 && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                    No hay stock disponible en lotes o derivados aún. Registra producción en{' '}
                    <strong>1. Control Diario y Lotes</strong> o crea un derivado primero.
                  </p>
                )}

                {itemsFacturaConValidacion.map((item, idx) => (
                  <div
                    key={idx}
                    className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 rounded-lg ${
                      item.excede ? 'bg-red-50 border border-red-300' : 'bg-white border border-slate-200'
                    }`}
                  >
                    <div className="sm:col-span-5">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Producto de Inventario Disponible
                      </label>
                      <select
                        required
                        value={item.origen_key}
                        onChange={(e) => handleSeleccionarItemInventario(idx, e.target.value)}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                      >
                        <option value="">Seleccionar producto en stock...</option>
                        {opcionesInventarioFactura.map((op) => (
                          <option key={op.key} value={op.key}>
                            {op.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Cant.{' '}
                        {item.disponible_actual !== null && item.disponible_actual !== undefined
                          ? `(Máx ${item.disponible_actual})`
                          : ''}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        required
                        value={item.cantidad}
                        onChange={(e) => {
                          const copia = [...facturaVenta.items_factura];
                          copia[idx] = { ...copia[idx], cantidad: e.target.value };
                          actualizarItemsFacturaVenta(copia);
                        }}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Precio Admin ($)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        required
                        value={item.precio_unitario}
                        onChange={(e) => {
                          const copia = [...facturaVenta.items_factura];
                          copia[idx] = { ...copia[idx], precio_unitario: e.target.value };
                          actualizarItemsFacturaVenta(copia);
                        }}
                        className="w-full bg-slate-100 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                      />
                    </div>

                    <div className="sm:col-span-3 flex items-center justify-between text-xs font-semibold text-slate-700 px-1 pt-3 sm:pt-4">
                      <span>
                        {item.excede ? (
                          <span className="text-red-700">Excede stock</span>
                        ) : (
                          `Sub: $${item.subtotal.toLocaleString()}`
                        )}
                      </span>
                      {facturaVenta.items_factura.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const copia = facturaVenta.items_factura.filter((_, i) => i !== idx);
                            actualizarItemsFacturaVenta(copia);
                          }}
                          className="text-red-600 font-bold hover:underline"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {facturaTieneStockExcedido && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 text-xs font-semibold">
                  Bloqueado: la cantidad solicitada en uno de los ítems supera el inventario disponible.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 text-xs">
                <div className="space-y-0.5">
                  <p className="text-slate-600">
                    Emisor: <strong>{datosEmpresa.razon_social}</strong> (NIT: {datosEmpresa.nit})
                  </p>
                  <p className="text-slate-500">{datosEmpresa.resolucion_dian}</p>
                </div>
                <div className="text-right space-y-0.5">
                  <p>
                    Subtotal: <strong>${subtotalFacturaActual.toLocaleString()}</strong>
                  </p>
                  <p>
                    IVA ({facturaVenta.iva_porcentaje}%):{' '}
                    <strong>${valorIvaFacturaActual.toLocaleString()}</strong>
                  </p>
                  <p className="text-sm font-bold text-emerald-900">
                    Total Factura: ${totalFacturaActual.toLocaleString()}
                  </p>
                </div>
              </div>

              <button
                type="submit"
                disabled={facturaTieneStockExcedido}
                className="w-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-bold py-2.5 rounded-lg text-sm"
              >
                {facturaTieneStockExcedido
                  ? 'Factura bloqueada (supera stock disponible)'
                  : `Emitir Factura y Ver Documento ($${totalFacturaActual.toLocaleString()})`}
              </button>
            </form>

            {/* Historial rápido de Facturas Emitidas */}
            {facturasEmitidas.length > 0 && (
              <div className="mt-6 pt-5 border-t border-slate-200 space-y-2">
                <h4 className="text-sm font-bold text-slate-800">
                  Facturas Emitidas ({facturasEmitidas.length})
                </h4>
                <div className="divide-y border rounded-xl bg-slate-50/50">
                  {facturasEmitidas.map((fac) => (
                    <div
                      key={fac.id}
                      className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {fac.numero_factura || 'FACTURA'} &bull;{' '}
                          {fac.cliente_nombre || fac.descripcion}
                        </p>
                        <p className="text-slate-500">
                          Fecha: {fac.fecha} &bull; Total:{' '}
                          <strong className="text-emerald-800">
                            ${Number(fac.monto || 0).toLocaleString()}
                          </strong>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFacturaVisible(fac)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                      >
                        Ver Factura / PDF
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* PESTAÑA 3: PRODUCTOS DERIVADOS */}
        {vistaActiva === 'derivados' && (
          <section className="space-y-6">
            <form
              onSubmit={handleCrearDerivado}
              className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
            >
              <h2 className="text-base font-bold text-slate-800">
                Crear Producto Derivado (Queso, Yogur, Cortes, Empacados)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Lote de Origen
                  </label>
                  <select
                    value={nuevoDerivado.lote_origen_id}
                    onChange={(e) =>
                      setNuevoDerivado({ ...nuevoDerivado, lote_origen_id: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">Seleccionar lote...</option>
                    {lotes.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.codigo} - {l.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Insumo Base
                  </label>
                  <select
                    value={nuevoDerivado.insumo_base}
                    onChange={(e) =>
                      setNuevoDerivado({ ...nuevoDerivado, insumo_base: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="LECHE">Leche (L)</option>
                    <option value="CARNE">Carne (Kg)</option>
                    <option value="HUEVO">Huevos (Und)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Cantidad de Insumo Usada
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    placeholder="Ej. 50"
                    value={nuevoDerivado.cantidad_insumo}
                    onChange={(e) =>
                      setNuevoDerivado({ ...nuevoDerivado, cantidad_insumo: e.target.value })
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Nombre derivado (ej. Queso)"
                  value={nuevoDerivado.nombre_derivado}
                  onChange={(e) =>
                    setNuevoDerivado({ ...nuevoDerivado, nombre_derivado: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  placeholder="Cantidad producida"
                  value={nuevoDerivado.cantidad_derivada}
                  onChange={(e) =>
                    setNuevoDerivado({ ...nuevoDerivado, cantidad_derivada: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <select
                  value={nuevoDerivado.unidad}
                  onChange={(e) => setNuevoDerivado({ ...nuevoDerivado, unidad: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="kg">kg</option>
                  <option value="L">Litros (L)</option>
                  <option value="und">Unidades (und)</option>
                </select>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="Precio venta unitario ($)"
                  value={nuevoDerivado.precio_unitario}
                  onChange={(e) =>
                    setNuevoDerivado({ ...nuevoDerivado, precio_unitario: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2 rounded-lg text-sm"
              >
                Guardar Derivado y Habilitar en Ventas
              </button>
            </form>

            <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-2">
              <h3 className="text-base font-bold text-slate-800">
                Stock de Derivados ({derivados.length})
              </h3>
              {derivados.length === 0 ? (
                <p className="text-sm text-slate-500">Aún no hay productos derivados creados.</p>
              ) : (
                <div className="divide-y">
                  {derivados.map((d) => (
                    <div key={d.id} className="py-2.5 flex justify-between items-center text-sm">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {d.nombre_derivado} — Stock: {d.cantidad_derivada} {d.unidad}
                        </p>
                        <p className="text-xs text-slate-500">
                          Precio: ${Number(d.precio_unitario || 0).toLocaleString()} / {d.unidad}{' '}
                          &bull; Base: {d.cantidad_insumo} {d.insumo_base}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setVentaProducto((prev) => ({
                            ...prev,
                            producto_tipo: 'DERIVADO',
                            derivado_id: d.id
                          }));
                          setVistaActiva('ventas');
                        }}
                        className="px-3 py-1 rounded bg-emerald-700 text-white text-xs font-semibold"
                      >
                        Vender
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* PESTAÑA 4: REPORTES Y GRÁFICAS */}
        {vistaActiva === 'reportes' && (
          <section className="space-y-6">
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
              <h2 className="text-base font-bold text-slate-800">Reporte por Lotes</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {lotes.map((l) => {
                  const dispHuevo = calcularDisponibleLote(l.id, 'HUEVO');
                  const dispLeche = calcularDisponibleLote(l.id, 'LECHE');
                  const dispCarne = calcularDisponibleLote(l.id, 'CARNE');

                  return (
                    <div
                      key={l.id}
                      className="border border-slate-200 rounded-xl p-4 space-y-2 bg-slate-50/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-slate-900">
                          {l.codigo} — {l.nombre}{' '}
                          <span className="text-xs font-normal text-slate-500">({l.especie})</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => setLoteSeleccionadoId(l.id)}
                          className="text-xs font-semibold text-emerald-700 hover:underline"
                        >
                          Ver gráfica
                        </button>
                      </div>
                      <p className="text-xs text-slate-600">
                        Disponible venta — Huevos: <strong>{dispHuevo.disponible}</strong> / Leche:{' '}
                        <strong>{dispLeche.disponible} L</strong> / Carne:{' '}
                        <strong>{dispCarne.disponible} kg</strong>
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3">
              <h2 className="text-base font-bold text-slate-800">Reportes y Registros</h2>
              {seguimientos.length === 0 ? (
                <p className="text-sm text-slate-500">No hay reportes registrados.</p>
              ) : (
                <div className="divide-y">
                  {seguimientos.map((s) => (
                    <div
                      key={s.id}
                      className="py-3 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {s.observaciones || `${s.tipo_registro}: ${s.valor_principal}`}
                        </p>
                        <p className="text-xs text-slate-500">
                          Lote: <strong>{s.lote_codigo || s.lote_id}</strong> &bull;{' '}
                          <strong>{s.tipo_registro}</strong>: <strong>{s.valor_principal}</strong>{' '}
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
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* PESTAÑA 5: COMPRAS, GASTOS, PRECIOS Y DATOS LEGALES (ADMIN) */}
        {vistaActiva === 'finanzas' && esAdmin && (
          <section className="space-y-6">
            {/* Datos legales de la empresa emisora (Colombia) */}
            <form
              onSubmit={handleGuardarDatosEmpresa}
              className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
            >
              <div>
                <h2 className="text-base font-bold text-slate-800">
                  Datos Legales de la Empresa Emisora (Facturación Colombia)
                </h2>
                <p className="text-xs text-slate-500">
                  Esta información aparece en el encabezado y pie legal de todas las facturas emitidas.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Razón Social / Nombre Empresa"
                  value={datosEmpresa.razon_social}
                  onChange={(e) =>
                    setDatosEmpresa({ ...datosEmpresa, razon_social: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm font-medium"
                />
                <input
                  type="text"
                  required
                  placeholder="NIT (ej. 900.123.456-7)"
                  value={datosEmpresa.nit}
                  onChange={(e) => setDatosEmpresa({ ...datosEmpresa, nit: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Teléfono / Celular"
                  value={datosEmpresa.telefono}
                  onChange={(e) =>
                    setDatosEmpresa({ ...datosEmpresa, telefono: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Dirección y Ciudad / Departamento"
                  value={datosEmpresa.direccion}
                  onChange={(e) =>
                    setDatosEmpresa({ ...datosEmpresa, direccion: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Resolución DIAN y Rango Autorizado"
                  value={datosEmpresa.resolucion_dian}
                  onChange={(e) =>
                    setDatosEmpresa({ ...datosEmpresa, resolucion_dian: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Régimen IVA / Calidad Tributaria"
                  value={datosEmpresa.regimen_iva}
                  onChange={(e) =>
                    setDatosEmpresa({ ...datosEmpresa, regimen_iva: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="bg-slate-900 hover:bg-slate-800 text-white font-semibold px-4 py-2 rounded-lg text-sm"
              >
                Guardar Datos Legales de la Empresa
              </button>
            </form>

            <form
              onSubmit={handleGuardarPreciosLote}
              className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
            >
              <h2 className="text-base font-bold text-slate-800">Precios de Venta por Lote</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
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
              className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4"
            >
              <h2 className="text-base font-bold text-slate-800">
                Registrar Compra o Gasto con Múltiples Productos
              </h2>

              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2">
                <label className="block text-xs font-bold text-emerald-900">
                  Cargar Factura de Compra (detecta monto, tipo de gasto y productos)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="file"
                    accept="image/*,.pdf,.txt"
                    onChange={(e) => handleSeleccionarFactura(e.target.files?.[0] || null)}
                    className="text-xs text-slate-700"
                  />
                  <input
                    type="text"
                    placeholder="O pega texto de la factura para detectar automáticamente"
                    value={nuevoMov.texto_factura_ocr}
                    onChange={(e) => {
                      const txt = e.target.value;
                      const det = analizarFacturaLocal(txt, nuevoMov.archivo?.name || '');
                      setNuevoMov((prev) => ({
                        ...prev,
                        texto_factura_ocr: txt,
                        categoria: det.tipo_gasto || prev.categoria,
                        monto: det.monto_detectado > 0 ? String(det.monto_detectado) : prev.monto,
                        productos_detectados: det.productos_detectados
                      }));
                    }}
                    className="border border-slate-300 bg-white rounded-lg px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={nuevoMov.tipo}
                  onChange={(e) => {
                    const t = e.target.value;
                    setNuevoMov({
                      ...nuevoMov,
                      tipo: t,
                      categoria: t === 'COMPRA' ? 'COMPRA_PRODUCTO' : 'ALIMENTO'
                    });
                  }}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="COMPRA">COMPRA</option>
                  <option value="GASTO">GASTO</option>
                </select>

                <select
                  value={nuevoMov.lote_id}
                  onChange={(e) => setNuevoMov({ ...nuevoMov, lote_id: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="">Seleccionar lote...</option>
                  {lotes.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.codigo} - {l.nombre}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  required
                  placeholder="Tipo de gasto / categoría"
                  value={nuevoMov.categoria}
                  onChange={(e) => setNuevoMov({ ...nuevoMov, categoria: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    Productos en la Compra ({nuevoMov.items_factura.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      actualizarItemsFactura([
                        ...nuevoMov.items_factura,
                        { producto: '', cantidad: '1', precio_unitario: '' }
                      ])
                    }
                    className="text-xs font-bold text-emerald-700 hover:underline"
                  >
                    + Agregar otro producto
                  </button>
                </div>

                {nuevoMov.items_factura.map((item, idx) => {
                  const sub = Number(item.cantidad || 0) * Number(item.precio_unitario || 0);
                  return (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                      <input
                        type="text"
                        placeholder="Producto (ej. Concentrado, Sal, Vacuna)"
                        value={item.producto}
                        onChange={(e) => {
                          const copia = [...nuevoMov.items_factura];
                          copia[idx] = { ...copia[idx], producto: e.target.value };
                          actualizarItemsFactura(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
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
                          actualizarItemsFactura(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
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
                          actualizarItemsFactura(copia);
                        }}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700 px-1">
                        <span>Sub: ${sub.toLocaleString()}</span>
                        {nuevoMov.items_factura.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const copia = nuevoMov.items_factura.filter((_, i) => i !== idx);
                              actualizarItemsFactura(copia);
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Descripción general"
                  value={nuevoMov.descripcion}
                  onChange={(e) => setNuevoMov({ ...nuevoMov, descripcion: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Valor total ($)"
                  value={nuevoMov.monto}
                  onChange={(e) => setNuevoMov({ ...nuevoMov, monto: e.target.value })}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2 rounded-lg text-sm"
              >
                Guardar Compra / Gasto
              </button>
            </form>

            <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3">
              <h2 className="text-base font-bold text-slate-800">
                Historial de Facturas, Ventas y Movimientos
              </h2>
              {movimientos.length === 0 ? (
                <p className="text-sm text-slate-500">No hay movimientos financieros aún.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="border-b text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-4">Fecha</th>
                        <th className="py-2 pr-4">Tipo / Categoría</th>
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
                        const esFactura = String(m.tipo || '').toUpperCase() === 'FACTURA';
                        return (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-4">{m.fecha}</td>
                            <td className="py-2.5 pr-4 font-semibold">
                              {m.tipo} • {m.categoria}
                            </td>
                            <td className="py-2.5 pr-4">{m.descripcion}</td>
                            <td
                              className={`py-2.5 pr-4 font-semibold ${
                                esIngreso ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {esIngreso ? '+' : '-'}${Number(m.monto || 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 space-x-1.5">
                              {esFactura && (
                                <button
                                  type="button"
                                  onClick={() => setFacturaVisible(m)}
                                  className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                                >
                                  Ver Factura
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

        {/* PESTAÑA 6: CUENTAS TEMPORALES */}
        {vistaActiva === 'temporales' && esAdmin && (
          <section className="space-y-6">
            <form
              onSubmit={handleCrearCuentaTemporal}
              className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3"
            >
              <h2 className="text-base font-bold text-slate-800">
                Crear Cuenta Temporal (Días o Meses)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Nombre del trabajador temporal"
                  value={nuevaCuentaTemp.nombre}
                  onChange={(e) =>
                    setNuevaCuentaTemp({ ...nuevaCuentaTemp, nombre: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="email"
                  required
                  placeholder="Correo de acceso"
                  value={nuevaCuentaTemp.email}
                  onChange={(e) =>
                    setNuevaCuentaTemp({ ...nuevaCuentaTemp, email: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <select
                  value={nuevaCuentaTemp.rol}
                  onChange={(e) =>
                    setNuevaCuentaTemp({ ...nuevaCuentaTemp, rol: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="OPERARIO">OPERARIO</option>
                  <option value="TECNICO">TECNICO</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="Duración (ej. 15)"
                  value={nuevaCuentaTemp.duracion_cantidad}
                  onChange={(e) =>
                    setNuevaCuentaTemp({
                      ...nuevaCuentaTemp,
                      duracion_cantidad: e.target.value
                    })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <select
                  value={nuevaCuentaTemp.duracion_tipo}
                  onChange={(e) =>
                    setNuevaCuentaTemp({ ...nuevaCuentaTemp, duracion_tipo: e.target.value })
                  }
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="DIAS">Días</option>
                  <option value="MESES">Meses</option>
                </select>
              </div>

              <button
                type="submit"
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-semibold px-4 py-2 rounded-lg text-sm"
              >
                Crear Cuenta Temporal
              </button>
            </form>

            <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3">
              <h3 className="text-base font-bold text-slate-800">Cuentas Temporales</h3>
              {cuentasTemporales.length === 0 ? (
                <p className="text-sm text-slate-500">No hay cuentas temporales creadas.</p>
              ) : (
                <div className="divide-y">
                  {cuentasTemporales.map((c) => (
                    <div
                      key={c.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {c.nombre} ({c.email}) — <span className="text-emerald-700">{c.rol}</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          Vigencia: {c.duracion_cantidad} {c.duracion_tipo.toLowerCase()} &bull;
                          Vence: {String(c.vence_en || '').slice(0, 10)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleEliminarCuentaTemporal(c.id)}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                      >
                        Eliminar Cuenta
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* MODAL DOCUMENTO DE FACTURA DE VENTA (IMPRIMIBLE / PDF) */}
      {facturaVisible && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div
            id="documento-factura-imprimible"
            className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-6 sm:p-8 space-y-5 my-8 border border-slate-300 text-slate-900"
          >
            {/* Membrete Legal Empresa Colombia */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-emerald-800 pb-4">
              <div>
                <h2 className="text-xl font-extrabold uppercase tracking-tight text-emerald-950">
                  {(facturaVisible.empresa_emisora || datosEmpresa).razon_social}
                </h2>
                <p className="text-xs font-bold text-slate-700">
                  NIT: {(facturaVisible.empresa_emisora || datosEmpresa).nit}
                </p>
                <p className="text-xs text-slate-600">
                  {(facturaVisible.empresa_emisora || datosEmpresa).direccion}
                </p>
                {(facturaVisible.empresa_emisora || datosEmpresa).telefono && (
                  <p className="text-xs text-slate-600">
                    Tel: {(facturaVisible.empresa_emisora || datosEmpresa).telefono}
                  </p>
                )}
                <p className="text-[11px] text-slate-500 mt-1">
                  {(facturaVisible.empresa_emisora || datosEmpresa).regimen_iva}
                </p>
              </div>

              <div className="text-right bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5">
                <p className="text-[11px] font-bold uppercase text-emerald-800">
                  Factura de Venta
                </p>
                <p className="text-lg font-extrabold text-slate-900">
                  {facturaVisible.numero_factura || 'FV-0001'}
                </p>
                <p className="text-xs text-slate-600">Fecha: {facturaVisible.fecha}</p>
              </div>
            </div>

            {/* Datos del Cliente y Pago */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 rounded-xl p-3.5 border border-slate-200 text-xs">
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase text-slate-500">
                  Adquiriente / Cliente
                </p>
                <p className="font-bold text-sm text-slate-900">
                  {facturaVisible.cliente_nombre || 'Consumidor Final'}
                </p>
                <p className="text-slate-700">
                  NIT / CC: <strong>{facturaVisible.cliente_nit || '222222222222'}</strong>
                </p>
              </div>
              <div className="space-y-1 sm:text-right">
                <p className="text-[10px] font-bold uppercase text-slate-500">
                  Condiciones de Pago
                </p>
                <p className="text-slate-700">
                  Forma de pago: <strong>{facturaVisible.forma_pago || 'CONTADO'}</strong>
                </p>
                <p className="text-slate-700">
                  Medio de pago: <strong>{facturaVisible.medio_pago || 'EFECTIVO'}</strong>
                </p>
                <p className="text-slate-500">
                  Elaborado por: {facturaVisible.autor_nombre || nombreUsuario}
                </p>
              </div>
            </div>

            {/* Tabla de Ítems */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border border-slate-200">
                <thead className="bg-slate-900 text-white uppercase text-[11px]">
                  <tr>
                    <th className="py-2 px-3">Cant.</th>
                    <th className="py-2 px-3">Descripción del Producto</th>
                    <th className="py-2 px-3 text-right">Vlr. Unitario</th>
                    <th className="py-2 px-3 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(Array.isArray(facturaVisible.items_factura) &&
                  facturaVisible.items_factura.length > 0
                    ? facturaVisible.items_factura
                    : [
                        {
                          cantidad: 1,
                          producto: facturaVisible.descripcion,
                          precio_unitario: facturaVisible.monto,
                          subtotal: facturaVisible.monto
                        }
                      ]
                  ).map((it, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-3 font-semibold">{it.cantidad}</td>
                      <td className="py-2 px-3">{it.producto}</td>
                      <td className="py-2 px-3 text-right">
                        ${Number(it.precio_unitario || 0).toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold">
                        $
                        {Number(
                          it.subtotal !== undefined
                            ? it.subtotal
                            : Number(it.cantidad || 0) * Number(it.precio_unitario || 0)
                        ).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totales */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 border-t pt-3">
              <div className="text-[11px] text-slate-500 max-w-sm space-y-1">
                <p className="font-semibold text-slate-700">
                  {(facturaVisible.empresa_emisora || datosEmpresa).resolucion_dian}
                </p>
                <p>
                  Esta factura de venta se asimila en todos sus efectos legales a una letra de
                  cambio según el Art. 774 del Código de Comercio Colombiano.
                </p>
              </div>

              <div className="w-full sm:w-64 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-600">Subtotal:</span>
                  <span className="font-semibold">
                    $
                    {Number(
                      facturaVisible.subtotal_factura !== undefined
                        ? facturaVisible.subtotal_factura
                        : facturaVisible.monto || 0
                    ).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    IVA ({Number(facturaVisible.iva_porcentaje || 0)}%):
                  </span>
                  <span className="font-semibold">
                    ${Number(facturaVisible.iva_valor || 0).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between border-t pt-1.5 text-sm font-extrabold text-emerald-900">
                  <span>TOTAL A PAGAR:</span>
                  <span>${Number(facturaVisible.monto || 0).toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Botones de Acción (Ocultos al imprimir) */}
            <div className="no-print flex flex-wrap justify-end gap-2 pt-3 border-t">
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
                className="px-4 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold"
              >
                Cerrar Documento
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
          onCreado={(trabajador) =>
            setMensajeEstado(
              `Trabajador ${trabajador?.nombre || 'registrado'} (${trabajador?.rol || 'OPERARIO'}) creado.`
            )
          }
        />
      )}
    </div>
  );
}
