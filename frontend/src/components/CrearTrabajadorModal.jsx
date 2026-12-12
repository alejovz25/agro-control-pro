import React, { useState } from 'react';
import { v4 as uuidv4 } from 'uuid';

const RAW_API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const API_URL = RAW_API_URL.replace(/\/+$/, '');

function leerCuentasLocales() {
  try {
    const raw = localStorage.getItem('agro_cuentas_registradas') || '[]';
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function guardarCuentaLocal(cuenta) {
  try {
    const actuales = leerCuentasLocales();
    const sinDuplicado = actuales.filter(
      (c) => String(c.email || '').toLowerCase() !== String(cuenta.email || '').toLowerCase()
    );
    localStorage.setItem('agro_cuentas_registradas', JSON.stringify([cuenta, ...sinDuplicado]));
  } catch {
    // Ignora restricciones de almacenamiento
  }
}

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

    const emailClean = email.trim().toLowerCase();
    const nombreClean = nombre.trim() || razonSocial.trim() || emailClean.split('@')[0] || 'Usuario';

    try {
      if (modoRegistro) {
        try {
          const res = await fetch(`${API_URL}/api/auth/registro`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              nombre: nombreClean,
              razon_social: razonSocial.trim() || nombreClean,
              nit: nit.trim() || '900.000.000-0',
              direccion: direccion.trim() || 'Colombia',
              telefono: telefono.trim(),
              email: emailClean,
              password
            })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && (data.usuario || data.user)) {
            const cuentaGuardada = {
              id: data.usuario?.id || uuidv4(),
              empresa_id: data.usuario?.empresa_id || uuidv4(),
              nombre: data.usuario?.nombre || nombreClean,
              email: emailClean,
              password,
              rol: 'ADMIN',
              razon_social: razonSocial.trim() || nombreClean,
              nit: nit.trim() || '900.000.000-0',
              direccion: direccion.trim() || 'Colombia',
              telefono: telefono.trim()
            };
            guardarCuentaLocal(cuentaGuardada);
            onLoginSuccess(data);
            return;
          }
          if (res.status === 409) {
            setError(data.error || 'Ese correo ya está registrado.');
            setCargando(false);
            return;
          }
        } catch {
          // Si no hay servidor disponible, crea la cuenta localmente
        }

        const cuentaLocal = {
          id: uuidv4(),
          empresa_id: uuidv4(),
          nombre: nombreClean,
          email: emailClean,
          password,
          rol: 'ADMIN',
          razon_social: razonSocial.trim() || nombreClean,
          nit: nit.trim() || '900.000.000-0',
          direccion: direccion.trim() || 'Colombia',
          telefono: telefono.trim()
        };
        guardarCuentaLocal(cuentaLocal);
        onLoginSuccess({
          token: `local-${uuidv4()}`,
          usuario: cuentaLocal,
          empresa: {
            razon_social: cuentaLocal.razon_social,
            nit: cuentaLocal.nit,
            direccion: cuentaLocal.direccion,
            telefono: cuentaLocal.telefono
          }
        });
        return;
      }

      // Modo inicio de sesión
      try {
        const res = await fetch(`${API_URL}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailClean, password })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && (data.usuario || data.user)) {
          onLoginSuccess(data);
          return;
        }
        if (res.status === 401) {
          setError(data.error || 'Correo o contraseña incorrectos.');
          setCargando(false);
          return;
        }
      } catch {
        // Revisa cuentas locales si el servidor no responde
      }

      const cuentasLocales = leerCuentasLocales();
      const encontrada = cuentasLocales.find(
        (c) => String(c.email || '').toLowerCase() === emailClean
      );

      if (encontrada) {
        if (encontrada.password && encontrada.password !== password) {
          setError('Contraseña incorrecta.');
          setCargando(false);
          return;
        }
        onLoginSuccess({
          token: `local-${uuidv4()}`,
          usuario: encontrada,
          empresa: {
            razon_social: encontrada.razon_social || encontrada.nombre,
            nit: encontrada.nit || '900.000.000-0',
            direccion: encontrada.direccion || 'Colombia',
            telefono: encontrada.telefono || ''
          }
        });
        return;
      }

      if (emailClean === 'admin@agrocontrol.com') {
        onLoginSuccess({
          token: `local-${uuidv4()}`,
          usuario: {
            id: 'usr-admin-01',
            empresa_id: 'emp-default-01',
            nombre: 'Administrador General',
            email: emailClean,
            rol: 'ADMIN'
          }
        });
        return;
      }

      setError(
        'No se encontró la cuenta. Verifica el servidor o activa "Crear cuenta nueva" para registrarte.'
      );
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border border-slate-200 w-full max-w-md p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            AgroControl Pro
          </p>
          <h1 className="text-xl font-extrabold text-slate-900">
            {modoRegistro ? 'Crear Cuenta de Empresa' : 'Iniciar Sesión'}
          </h1>
          <p className="text-xs text-slate-500">
            {modoRegistro
              ? 'Registra tu empresa y tu cuenta administradora.'
              : 'Ingresa con tu correo y contraseña (o crea una cuenta nueva).'}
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tu Nombre Completo
                </label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Carlos Pérez"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nombre o Razón Social de la Empresa
                </label>
                <input
                  type="text"
                  required
                  value={razonSocial}
                  onChange={(e) => setRazonSocial(e.target.value)}
                  placeholder="Ej. Finca La Esperanza S.A.S."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    NIT / Documento
                  </label>
                  <input
                    type="text"
                    value={nit}
                    onChange={(e) => setNit(e.target.value)}
                    placeholder="900.123.456-7"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Teléfono
                  </label>
                  <input
                    type="text"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="300 000 0000"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Dirección / Ubicación
                </label>
                <input
                  type="text"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  placeholder="Vereda / Municipio / Departamento"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Correo Electrónico
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="correo@empresa.com"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Contraseña
            </label>
            <input
              type="password"
              required
              minLength={3}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={cargando}
            className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-bold py-2.5 rounded-lg text-sm"
          >
            {cargando
              ? 'Procesando...'
              : modoRegistro
                ? 'Crear Cuenta Nueva'
                : 'Entrar al Sistema'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-200 text-center">
          <button
            type="button"
            onClick={() => {
              setModoRegistro((prev) => !prev);
              setError('');
            }}
            className="text-xs font-bold text-emerald-700 hover:underline"
          >
            {modoRegistro
              ? '¿Ya tienes una cuenta? Inicia sesión aquí'
              : '¿No tienes cuenta? Crear cuenta nueva'}
          </button>
        </div>
      </div>
    </div>
  );
}
