import React, { useState, useRef } from 'react';
import { X, CheckCircle, AlertTriangle, Search } from 'lucide-react';
import { comprasService, posService } from '../../services/api';

const PLANTILLA = 'codigo_barras;sku;producto;cantidad;costo_unitario\n' +
    '7801234567890;;Spray ejemplo 400 ml;12;2100\n' +
    ';LOOP-157;Spray Loop 157 Sligo 400 ml;6;2300\n';

const peso = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

const Borrador = ({ producto }) => producto?.activo === false
    ? <span className="ml-1 text-[10px] font-bold uppercase bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded align-middle">Borrador</span>
    : null;

function descargarPlantilla() {
    // BOM: Excel en Windows abre bien las tildes
    const blob = new Blob(['﻿' + PLANTILLA], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-factura.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Buscador para elegir a mano el producto de una fila no reconocida. */
function BuscadorFila({ onElegir }) {
    const [texto, setTexto] = useState('');
    const [resultados, setResultados] = useState([]);
    const temporizador = useRef(null);
    const ultima = useRef(0);

    const buscar = (valor) => {
        setTexto(valor);
        clearTimeout(temporizador.current);
        const numero = ++ultima.current;
        if (valor.trim().length < 2) { setResultados([]); return; }
        temporizador.current = setTimeout(async () => {
            try {
                const data = await posService.buscarProductoPorNombre(valor.trim(), true);
                if (numero === ultima.current) setResultados((data || []).slice(0, 6));
            } catch { if (numero === ultima.current) setResultados([]); }
        }, 250);
    };

    return (
        <div className="relative">
            <div className="flex items-center gap-1 border border-gray-300 rounded px-2 bg-white">
                <Search className="w-3.5 h-3.5 text-gray-400" />
                <input value={texto} onChange={e => buscar(e.target.value)} placeholder="Buscar producto..."
                    className="w-full py-1 text-sm outline-none" />
            </div>
            {resultados.length > 0 && (
                <ul className="absolute z-30 left-0 right-0 bg-white border border-gray-200 rounded shadow-lg mt-1 max-h-48 overflow-y-auto">
                    {resultados.map(p => (
                        <li key={p.id_shopify}>
                            <button type="button" onClick={() => { onElegir(p); setTexto(''); setResultados([]); }}
                                className="w-full text-left px-2 py-1.5 text-sm hover:bg-blue-50 cursor-pointer">
                                {p.nombre}<Borrador producto={p} />
                                <span className="block text-[11px] text-gray-500">{p.sku ? `SKU ${p.sku}` : ''}{p.codigo_barras ? ` · ${p.codigo_barras}` : ''}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * Carga el detalle de una factura de compra desde un Excel/CSV.
 * Muestra cada fila con el producto de Shopify que le corresponde (o para elegirlo)
 * y, al confirmar, entrega la lista a "Ingresar Factura" con onAgregar([...]).
 */
export default function ModalImportarArchivo({ onAgregar, onClose }) {
    const [cargando, setCargando] = useState(false);
    const [error, setError] = useState('');
    const [filas, setFilas] = useState(null);   // [{..., elegido, incluir}]

    const subir = async (archivo) => {
        if (!archivo) return;
        setError('');
        setCargando(true);
        try {
            const datos = await comprasService.importarDetalle(archivo);
            setFilas(datos.filas.map(f => ({
                ...f,
                // Solo lo encontrado por código o SKU queda elegido; lo sugerido por nombre lo confirma el usuario
                elegido: f.estado === 'ENCONTRADO' ? f.producto : null,
                incluir: f.estado === 'ENCONTRADO',
            })));
        } catch (e) {
            setError(e.response?.data?.error || 'No se pudo leer el archivo.');
        } finally {
            setCargando(false);
        }
    };

    const cambiar = (indice, cambios) =>
        setFilas(prev => prev.map((f, i) => (i === indice ? { ...f, ...cambios } : f)));

    const elegir = (indice, producto) => cambiar(indice, { elegido: producto, incluir: !!producto });

    const listas = (filas || []).filter(f => f.incluir && f.elegido && Number(f.cantidad) >= 1);
    const pendientes = (filas || []).filter(f => !f.elegido).length;

    const agregar = () => {
        onAgregar(listas.map(f => ({
            producto: f.elegido,
            cantidad: Math.round(Number(f.cantidad)),
            costo_unitario: Number(f.costo_unitario) || 0,
        })));
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-2 sm:p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col">
                <div className="flex items-center justify-between p-4 border-b">
                    <h3 className="text-lg font-bold text-slate-800">Cargar productos desde un archivo</h3>
                    <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 cursor-pointer" aria-label="Cerrar"><X className="w-5 h-5" /></button>
                </div>

                {!filas && (
                    <div className="p-6 space-y-4">
                        <p className="text-sm text-slate-600">
                            Sube un <strong>Excel (.xlsx)</strong> o <strong>CSV</strong> con una fila por producto. Necesita la columna
                            <strong> Cantidad</strong> y al menos una de: <strong>Código de barras</strong>, <strong>SKU</strong> o
                            <strong> Producto</strong>. Opcional: <strong>Costo unitario</strong>. Los títulos pueden tener otros nombres
                            habituales (EAN, Descripción, Cant., Precio unitario…) y estar en cualquier orden.
                        </p>
                        <label className={`block border-2 border-dashed rounded-xl p-8 text-center cursor-pointer ${cargando ? 'opacity-60' : 'hover:bg-blue-50 border-blue-300'}`}>
                            <input type="file" accept=".xlsx,.xlsm,.csv,.txt" className="hidden" disabled={cargando}
                                onChange={e => { subir(e.target.files?.[0]); e.target.value = ''; }} />
                            <span className="font-bold text-blue-700">{cargando ? 'Leyendo el archivo...' : 'Elegir archivo'}</span>
                            <span className="block text-xs text-slate-500 mt-1">.xlsx o .csv · máximo 3 MB</span>
                        </label>
                        <button type="button" onClick={descargarPlantilla} className="text-sm text-blue-700 underline cursor-pointer">
                            Descargar plantilla de ejemplo (CSV, se abre en Excel)
                        </button>
                        {error && <p className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</p>}
                    </div>
                )}

                {filas && (
                    <>
                        <div className="px-4 py-2 flex flex-wrap gap-2 text-xs border-b bg-slate-50">
                            <span className="px-2 py-1 rounded bg-green-100 text-green-800 font-bold">{filas.filter(f => f.estado === 'ENCONTRADO').length} encontrados</span>
                            <span className="px-2 py-1 rounded bg-blue-100 text-blue-800 font-bold">{filas.filter(f => f.estado === 'SUGERIDO').length} por confirmar</span>
                            <span className="px-2 py-1 rounded bg-red-100 text-red-700 font-bold">{filas.filter(f => ['NO_ENCONTRADO', 'ERROR'].includes(f.estado)).length} sin producto</span>
                            <button type="button" onClick={() => setFilas(null)} className="ml-auto text-blue-700 underline cursor-pointer">Cargar otro archivo</button>
                        </div>

                        <div className="flex-1 overflow-auto">
                            <table className="w-full text-sm">
                                <thead className="bg-slate-50 text-slate-500 sticky top-0 z-10">
                                    <tr>
                                        <th className="p-2 w-8"></th>
                                        <th className="p-2 text-left font-medium">En el archivo</th>
                                        <th className="p-2 text-left font-medium">Producto en Shopify</th>
                                        <th className="p-2 text-right font-medium w-20">Cant.</th>
                                        <th className="p-2 text-right font-medium w-28">Costo unit.</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {filas.map((f, i) => (
                                        <tr key={f.fila} className={f.incluir && f.elegido ? '' : 'bg-gray-50/60'}>
                                            <td className="p-2 text-center align-top">
                                                <input type="checkbox" checked={!!(f.incluir && f.elegido)} disabled={!f.elegido}
                                                    onChange={e => cambiar(i, { incluir: e.target.checked })} />
                                            </td>
                                            <td className="p-2 align-top">
                                                <span className="text-[11px] text-gray-400">Fila {f.fila}</span>
                                                <span className="block text-slate-800">{f.nombre || <em className="text-gray-400">sin nombre</em>}</span>
                                                <span className="block text-[11px] text-gray-500 font-mono">
                                                    {[f.codigo_barras, f.sku && `SKU ${f.sku}`].filter(Boolean).join(' · ')}
                                                </span>
                                            </td>
                                            <td className="p-2 align-top min-w-[240px]">
                                                {f.elegido ? (
                                                    <div className="flex items-start gap-1.5">
                                                        <CheckCircle className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                                                        <div className="min-w-0">
                                                            <span className="text-slate-800">{f.elegido.nombre}</span><Borrador producto={f.elegido} />
                                                            <button type="button" onClick={() => elegir(i, null)}
                                                                className="block text-[11px] text-blue-700 underline cursor-pointer">cambiar</button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-1.5">
                                                        {f.error && (
                                                            <p className="flex items-start gap-1 text-xs text-red-700">
                                                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {f.error}
                                                            </p>
                                                        )}
                                                        {f.candidatos?.length > 0 && (
                                                            <select defaultValue="" onChange={e => elegir(i, f.candidatos.find(c => c.id_shopify === e.target.value) || null)}
                                                                className="w-full p-1.5 border border-blue-300 rounded text-sm bg-white">
                                                                <option value="">¿Es alguno de estos? Elige…</option>
                                                                {f.candidatos.map(c => (
                                                                    <option key={c.id_shopify} value={c.id_shopify}>
                                                                        {c.nombre}{c.activo === false ? ' (borrador)' : ''}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        )}
                                                        {!f.candidatos?.length && !f.error && <p className="text-xs text-red-700">No se encontró en Shopify.</p>}
                                                        <BuscadorFila onElegir={p => elegir(i, p)} />
                                                    </div>
                                                )}
                                            </td>
                                            <td className="p-2 align-top">
                                                <input type="number" min="1" value={f.cantidad ?? ''}
                                                    onChange={e => cambiar(i, { cantidad: e.target.value })}
                                                    className="w-full p-1 border border-gray-300 rounded text-right" />
                                            </td>
                                            <td className="p-2 align-top">
                                                <input type="number" min="0" value={f.costo_unitario ?? 0}
                                                    onChange={e => cambiar(i, { costo_unitario: e.target.value })}
                                                    className="w-full p-1 border border-gray-300 rounded text-right" />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="p-4 border-t flex flex-wrap items-center justify-between gap-3">
                            <p className="text-sm text-slate-600">
                                {listas.length} {listas.length === 1 ? 'producto listo' : 'productos listos'} ·
                                {' '}{listas.reduce((s, f) => s + Math.round(Number(f.cantidad)), 0)} unidades ·
                                {' '}{peso(listas.reduce((s, f) => s + Math.round(Number(f.cantidad)) * (Number(f.costo_unitario) || 0), 0))}
                                {pendientes > 0 && <span className="text-amber-700"> · {pendientes} sin producto (no se agregan)</span>}
                            </p>
                            <div className="flex gap-2">
                                <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 font-medium cursor-pointer">Cancelar</button>
                                <button type="button" onClick={agregar} disabled={!listas.length}
                                    className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 disabled:opacity-50 cursor-pointer">
                                    Agregar al detalle
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
