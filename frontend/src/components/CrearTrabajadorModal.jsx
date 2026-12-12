import React, { useState } from 'react';
import { v4 as uuidv4 } from 'uuid';

const RAW_API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const API_URL = RAW_API_URL.replace(/\/+$/, '');

function leerToken() {
  try {
    return localStorage.getItem('agro_token') || '';
  } catch {
    return '';
  }
}

export default function CrearTrabajadorModal({ onClose, onCreado }) {
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rol, setRol] = useState('OPERARIO');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setCargando(true);

    const nombreClean = nombre.trim();
    const emailClean = email.trim().toLowerCase();
    const rolClean = String(rol || 'OPERARIO').toUpperCase();

    let creadoEnServidor = null;

    try {
      const token = leerToken();
      if (token && navigator.onLine) {
        const res = await fetch(`${API_URL}/api/auth/trabajadores`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            nombre: nombreClean,
            email: emailClean,
            password,
            rol: rolClean
          })
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          creadoEnServidor = data.usuario || data.trabajador || data;
        }
      }
    } catch {
      // Si el servidor falla o no responde, se registra localmente sin bloquear al usuario
    }

    const trabajadorFinal = {
      id: creadoEnServidor?.id || uuidv4(),
      nombre: creadoEnServidor?.nombre || nombreClean,
      email: creadoEnServidor?.email || emailClean,
      rol: String(creadoEnServidor?.rol || rolClean).toUpperCase()
    };

    try {
      if (typeof onCreado === 'function') {
        onCreado(trabajadorFinal);
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'No se pudo cerrar la ventana');
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4 border border-slate-200">
        <div className="flex items-start justify-between gap-3 border-b pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Registrar Nuevo Miembro</h2>
            <p className="text-xs text-slate-500">
              Agrega un operario o técnico a tu equipo de trabajo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="text-slate-400 hover:text-slate-700 text-2xl leading-none"
          >
            &times;
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="trab-nombre"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Nombre Completo
            </label>
            <input
              id="trab-nombre"
              type="text"
              required
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej. Ana María Gómez"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="trab-email"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Correo Electrónico
            </label>
            <input
              id="trab-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="miembro@empresa.com"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="trab-password"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Contraseña Temporal
            </label>
            <input
              id="trab-password"
              type="password"
              required
              minLength={4}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 4 caracteres"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="trab-rol"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Rol en la Aplicación
            </label>
            <select
              id="trab-rol"
              value={rol}
              onChange={(e) => setRol(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-medium"
            >
              <option value="OPERARIO">OPERARIO (Control diario, ventas, facturas e inventario)</option>
              <option value="TECNICO">TECNICO (Sanidad, medicamentos y reportes)</option>
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={cargando}
              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold"
            >
              {cargando ? 'Guardando...' : 'Guardar Miembro'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
