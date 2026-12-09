import React, { useState } from 'react';

const RAW_API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const API_URL = RAW_API_URL.replace(/\/+$/, '');

export default function LoginView({ onLoginSuccess }) {
  const [modoRegistro, setModoRegistro] = useState(false);
  const [nombre, setNombre] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [nit, setNit] = useState('');
  const [direccion, setDireccion] = useState('');
  const [telefono, setTelefono] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setCargando(true);

    try {
      const endpoint = modoRegistro ? '/api/auth/registro' : '/api/auth/login';
      const payload = modoRegistro
        ? {
            nombre: nombre.trim(),
            razon_social: razonSocial.trim() || nombre.trim(),
            nombre_empresa: razonSocial.trim() || nombre.trim(),
            nit: nit.trim(),
            direccion: direccion.trim(),
            telefono: telefono.trim(),
            email: email.trim().toLowerCase(),
            password
          }
        : {
            email: email.trim().toLowerCase(),
            password
          };

      const res = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ||
            (modoRegistro
              ? 'No se pudo registrar la cuenta o empresa'
              : 'Correo o contraseña incorrectos')
        );
      }

      const usuarioBase = data.usuario || data.user || {};
      const payloadEnriquecido = {
        ...data,
        usuario: {
          ...usuarioBase,
          nombre: usuarioBase.nombre || nombre.trim() || email.trim(),
          email: usuarioBase.email || email.trim().toLowerCase(),
          rol: String(usuarioBase.rol || usuarioBase.role || 'ADMIN').toUpperCase(),
          razon_social:
            usuarioBase.razon_social ||
            data.razon_social ||
            razonSocial.trim() ||
            usuarioBase.nombre ||
            nombre.trim(),
          nit: usuarioBase.nit || data.nit || nit.trim(),
          direccion: usuarioBase.direccion || data.direccion || direccion.trim(),
          telefono: usuarioBase.telefono || data.telefono || telefono.trim()
        }
      };

      onLoginSuccess(payloadEnriquecido);
    } catch (err) {
      setError(err.message || 'Error de conexión con el servidor');
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-1">
          <span className="inline-block px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 text-xs font-bold">
            AgroControl Pro
          </span>
          <h1 className="text-xl font-extrabold text-emerald-900">
            {modoRegistro ? 'Crear Cuenta y Empresa' : 'Iniciar Sesión'}
          </h1>
          <p className="text-xs text-slate-500">
            {modoRegistro
              ? 'Registra tu empresa y cuenta principal para comenzar.'
              : 'Ingresa con tu correo y contraseña para administrar tu operación.'}
          </p>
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
          {modoRegistro && (
            <>
              <div>
                <label
                  htmlFor="login-nombre"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tu Nombre Completo
                </label>
                <input
                  id="login-nombre"
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Carlos Mendoza"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="login-empresa"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nombre o Razón Social
                  </label>
                  <input
                    id="login-empresa"
                    type="text"
                    required
                    value={razonSocial}
                    onChange={(e) => setRazonSocial(e.target.value)}
                    placeholder="Ej. Finca La Esperanza"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-nit"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    NIT
                  </label>
                  <input
                    id="login-nit"
                    type="text"
                    value={nit}
                    onChange={(e) => setNit(e.target.value)}
                    placeholder="Ej. 900.123.456-7"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="login-direccion"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Dirección / Vereda
                  </label>
                  <input
                    id="login-direccion"
                    type="text"
                    value={direccion}
                    onChange={(e) => setDireccion(e.target.value)}
                    placeholder="Ej. Vereda El Prado"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-telefono"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Teléfono
                  </label>
                  <input
                    id="login-telefono"
                    type="text"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="Ej. 300 000 0000"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Correo Electrónico
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="correo@ejemplo.com"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Contraseña
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete={modoRegistro ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={cargando}
            className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-bold py-2.5 rounded-lg text-sm transition"
          >
            {cargando
              ? 'Procesando...'
              : modoRegistro
                ? 'Registrar Empresa y Entrar'
                : 'Entrar al Sistema'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-200 text-center">
          <button
            type="button"
            onClick={() => {
              setError('');
              setModoRegistro((prev) => !prev);
            }}
            className="text-xs font-bold text-emerald-800 hover:underline"
          >
            {modoRegistro
              ? '¿Ya tienes una cuenta? Inicia sesión aquí'
              : '¿Eres nuevo? Registra tu empresa aquí'}
          </button>
        </div>
      </div>
    </div>
  );
}
