import React, { useState, useEffect, useRef, useCallback } from 'react';
import ScannerInput from './ScannerInput';
import ModalNuevoProveedor from './ModalNuevoProveedor';
import ModalAsociarCodigo from './ModalAsociarCodigo';
import ModalImportarArchivo from './ModalImportarArchivo';
import { posService, comprasService } from '../../services/api';

export default function IngresoFactura() {
    const [paso, setPaso] = useState(1);
    const [cabecera, setCabecera] = useState({
        folio: '',
        proveedor: '',
        fecha_emision: ''
    });
    const [detalles, setDetalles] = useState([]);
    
    const [loading, setLoading] = useState(false);
    const [proveedores, setProveedores] = useState([]);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [busquedaTexto, setBusquedaTexto] = useState('');
    const [sugerencias, setSugerencias] = useState([]);
    // Código leído que no existe en Shopify (abre el modal para asociarlo)
    const [codigoSinAsociar, setCodigoSinAsociar] = useState(null);
    const [importando, setImportando] = useState(false);   // modal "Cargar desde archivo"

    // --- REFERENCIAS PARA EL ESCUDO ANTI-ESCÁNER EN LOS INPUTS ---
    const inputScanBuffer = useRef('');
    const inputScanTimeout = useRef(null);
    const lastInputTime = useRef(Date.now());

    useEffect(() => {
        cargarProveedores();
    }, []);

    const cargarProveedores = async () => {
        try {
            const data = await comprasService.obtenerProveedores();
            setProveedores(data);
        } catch (error) {
            console.error("Error al cargar proveedores", error);
        }
    };

    const handleProveedorCreado = (nuevoProveedor) => {
        setProveedores([...proveedores, nuevoProveedor]);
        setCabecera({ ...cabecera, proveedor: nuevoProveedor.id });
        setIsModalOpen(false);
    };

    const handleScan = async (codigo) => {
        try {
            const producto = await posService.buscarProducto(codigo, true);   // incluye borradores
            agregarProductoAlDetalle(producto);
        } catch (error) {
            if (error.response?.status === 404) {
                // Código desconocido: ofrecemos asociarlo a un producto existente
                setCodigoSinAsociar(codigo);
            } else {
                alert("No se pudo consultar Shopify. Revisa la conexión e intenta de nuevo.");
            }
        }
    };

    const handleCodigoAsociado = (producto) => {
        agregarProductoAlDetalle(producto);
        setCodigoSinAsociar(null);
    };

    const cerrarModalAsociar = useCallback(() => setCodigoSinAsociar(null), []);

    const agregarProductoAlDetalle = (producto) => {
        setDetalles(prevDetalles => {
            // Hay productos sin código de barras ni SKU: nunca usamos null
            const skuProducto = producto.codigo_barras || producto.sku || '';
            // Cada fila se identifica por su variante de Shopify, que siempre es
            // única. (Si se usara el SKU, dos productos sin SKU se mezclarían.)
            const esMismo = (item) => item.shopify_variant_id === producto.id_shopify;
            const existe = prevDetalles.find(esMismo);

            if (existe) {
                return prevDetalles.map(item =>
                    esMismo(item)
                        // Si recién se le asoció un código de barras, lo mostramos
                        ? { ...item, sku: skuProducto || item.sku, cantidad: Number(item.cantidad) + 1 }
                        : item
                );
            }
            
            return [...prevDetalles, {
                sku: skuProducto, 
                shopify_variant_id: producto.id_shopify,
                nombre: producto.nombre,
                cantidad: 1,
                costo_unitario: 0 
            }];
        });
    };

    // Cada letra lanzaba una búsqueda; si la de "sl" llegaba después que la de "sligo",
    // la lista mostraba resultados viejos. Ahora se espera a que dejes de escribir
    // y solo se muestra la respuesta de la última búsqueda.
    const busquedaTimer = useRef(null);
    const ultimaBusqueda = useRef(0);
    useEffect(() => () => clearTimeout(busquedaTimer.current), []);

    const handleBuscarPorTexto = (texto) => {
        setBusquedaTexto(texto);
        clearTimeout(busquedaTimer.current);
        const numero = ++ultimaBusqueda.current;
        if (texto.trim().length < 2) {
            setSugerencias([]);
            return;
        }
        busquedaTimer.current = setTimeout(async () => {
            try {
                // Incluye borradores: la mercadería puede llegar antes de publicar el producto en Shopify
                const resultados = await posService.buscarProductoPorNombre(texto.trim(), true);
                if (numero === ultimaBusqueda.current) setSugerencias(resultados || []);
            } catch (error) {
                console.error("Error al buscar productos:", error);
                if (numero === ultimaBusqueda.current) setSugerencias([]);
            }
        }, 250);
    };

    // Productos cargados desde un Excel/CSV: se suman al detalle (si ya estaba, suma la cantidad)
    const agregarImportados = (lista) => {
        setDetalles(prev => {
            const nuevos = [...prev];
            for (const { producto, cantidad, costo_unitario } of lista) {
                const i = nuevos.findIndex(item => item.shopify_variant_id === producto.id_shopify);
                if (i >= 0) {
                    nuevos[i] = {
                        ...nuevos[i],
                        cantidad: Number(nuevos[i].cantidad) + cantidad,
                        costo_unitario: costo_unitario || nuevos[i].costo_unitario,
                    };
                } else {
                    nuevos.push({
                        sku: producto.codigo_barras || producto.sku || '',
                        shopify_variant_id: producto.id_shopify,
                        nombre: producto.nombre,
                        cantidad,
                        costo_unitario,
                    });
                }
            }
            return nuevos;
        });
        setImportando(false);
    };

    const agregarProductoDesdeBusqueda = (producto) => {
        agregarProductoAlDetalle(producto);
        setBusquedaTexto('');
        setSugerencias([]);
    };

    const actualizarDetalle = (variantId, campo, valor) => {
        setDetalles(prev => prev.map(item => 
            item.shopify_variant_id === variantId ? { ...item, [campo]: valor === '' ? '' : Number(valor) } : item
        ));
    };

    const eliminarProducto = (variantId) => {
        setDetalles(prev => prev.filter(item => item.shopify_variant_id !== variantId));
    };

    const handleCancelar = () => {
        if (window.confirm("¿Estás seguro de que deseas cancelar este ingreso? Se perderán todos los datos y productos escaneados.")) {
            setCabecera({ folio: '', proveedor: '', fecha_emision: '' });
            setDetalles([]);
            setPaso(1);
            setBusquedaTexto('');
            setSugerencias([]);
        }
    };

    const handleGuardarFactura = async () => {
        setLoading(true);
        try {
            const payload = {
                ...cabecera,
                detalles: detalles.map(({ nombre, ...resto }) => resto) 
            };

            const response = await comprasService.ingresarFactura(payload);
            alert("¡Éxito! " + response.mensaje);
            
            setCabecera({ folio: '', proveedor: '', fecha_emision: '' });
            setDetalles([]);
            setPaso(1);
        } catch (error) {
            console.error("Error:", error.response?.data);
            alert("Hubo un error al procesar la factura.");
        } finally {
            setLoading(false);
        }
    };

    const calcularTotal = () => {
        return detalles.reduce((total, item) => total + (Number(item.costo_unitario) * Number(item.cantidad)), 0);
    };
    
    const calcularUnidades = () => {
        return detalles.reduce((total, item) => total + Number(item.cantidad), 0);
    };

    // --- LÓGICA INTELIGENTE ANTI-CORRUPCIÓN DE INPUTS ---
    const handleInputKeyDown = (e, variantId, campo, valorOriginal) => {
        // Permitimos que el humano borre o navegue sin problemas
        if (e.key === 'Backspace' || e.key === 'Tab' || e.key.startsWith('Arrow')) return;

        const now = Date.now();
        const timeDiff = now - lastInputTime.current;
        lastInputTime.current = now;

        // Si las teclas entran en menos de 30ms, es la pistola escaneando
        if (timeDiff < 30 || inputScanBuffer.current.length > 1) {
            e.stopPropagation(); // Bloquea al componente global para evitar duplicados
            
            if (e.key === 'Enter') {
                e.preventDefault();
                if (inputScanBuffer.current.length > 3) {
                    // 1. Enviamos el código atrapado a Shopify
                    handleScan(inputScanBuffer.current);
                    
                    // 2. Restauramos la celda a la cantidad que tenía el usuario originalmente
                    actualizarDetalle(variantId, campo, valorOriginal);
                }
                inputScanBuffer.current = '';
                e.target.blur(); // Quitamos el cursor de la celda por seguridad
                return;
            }

            // Atrapamos la letra/número y evitamos que se escriba en la celda
            inputScanBuffer.current += e.key;
            e.preventDefault(); 
        } else {
            // Primer impacto (puede ser humano tecleando, o la primera letra de la pistola)
            if (e.key.length === 1) {
                inputScanBuffer.current = e.key;
            }
        }

        // Limpiamos el buffer si el humano está simplemente tecleando lento
        clearTimeout(inputScanTimeout.current);
        inputScanTimeout.current = setTimeout(() => {
            inputScanBuffer.current = '';
        }, 50);
    };

    return (
        <div className="p-6 bg-gray-50 min-h-screen">
            {/* El escáner global se pausa mientras el modal de asociar código está abierto */}
            {paso === 2 && !codigoSinAsociar && !importando && <ScannerInput onScan={handleScan} />}
            {importando && <ModalImportarArchivo onAgregar={agregarImportados} onClose={() => setImportando(false)} />}

            <div className="bg-white rounded-lg p-8 w-full max-w-5xl mx-auto shadow-xl border border-gray-100">
                <h2 className="text-2xl font-bold mb-8 text-gray-800 text-center">Ingreso de Mercadería</h2>
                
                {/* Stepper */}
                <div className="flex items-center justify-center mb-10">
                    <div className={`flex items-center ${paso >= 1 ? 'text-blue-600' : 'text-gray-400'}`}>
                        <div className={`rounded-full h-10 w-10 flex items-center justify-center border-2 font-bold ${paso >= 1 ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}`}>1</div>
                        <span className="ml-2 font-medium hidden sm:block">Documento</span>
                    </div>
                    <div className={`w-16 h-1 mx-4 rounded ${paso >= 2 ? 'bg-blue-600' : 'bg-gray-200'}`}></div>
                    
                    <div className={`flex items-center ${paso >= 2 ? 'text-blue-600' : 'text-gray-400'}`}>
                        <div className={`rounded-full h-10 w-10 flex items-center justify-center border-2 font-bold ${paso >= 2 ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}`}>2</div>
                        <span className="ml-2 font-medium hidden sm:block">Escaneo / Búsqueda</span>
                    </div>
                    <div className={`w-16 h-1 mx-4 rounded ${paso === 3 ? 'bg-blue-600' : 'bg-gray-200'}`}></div>
                    
                    <div className={`flex items-center ${paso === 3 ? 'text-blue-600' : 'text-gray-400'}`}>
                        <div className={`rounded-full h-10 w-10 flex items-center justify-center border-2 font-bold ${paso === 3 ? 'border-blue-600 bg-blue-50' : 'border-gray-300'}`}>3</div>
                        <span className="ml-2 font-medium hidden sm:block">Confirmación</span>
                    </div>
                </div>

                {/* PASO 1 */}
                {paso === 1 && (
                    <div className="animate-fade-in">
                        <div className="bg-gray-50 p-6 rounded-lg border border-gray-200 space-y-6">
                            <h3 className="text-lg font-semibold text-gray-700 border-b pb-2">Datos de la Factura</h3>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">Folio Factura</label>
                                    <input 
                                        type="text" 
                                        placeholder="Ej: 15480"
                                        className="w-full p-3 border border-gray-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                                        value={cabecera.folio}
                                        onChange={e => setCabecera({...cabecera, folio: e.target.value})}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">Proveedor</label>
                                    <div className="flex gap-2 items-stretch">
                                        <select 
                                            className="flex-1 min-w-0 p-3 border border-gray-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                                            value={cabecera.proveedor}
                                            onChange={e => setCabecera({...cabecera, proveedor: e.target.value})}
                                        >
                                            <option value="">Seleccione...</option>
                                            {proveedores.map(prov => (
                                                <option key={prov.id} value={prov.id}>
                                                    {prov.razon_social} ({prov.rut})
                                                </option>
                                            ))}
                                        </select>
                                        <button 
                                            type="button"
                                            onClick={() => setIsModalOpen(true)}
                                            className="flex-shrink-0 w-12 flex items-center justify-center bg-blue-100 text-blue-700 border border-blue-300 rounded-lg text-xl font-bold hover:bg-blue-200 transition-colors"
                                            title="Agregar nuevo proveedor"
                                        >
                                            +
                                        </button>
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">Fecha Emisión</label>
                                    <input 
                                        type="date" 
                                        className="w-full p-3 border border-gray-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                                        value={cabecera.fecha_emision}
                                        onChange={e => setCabecera({...cabecera, fecha_emision: e.target.value})}
                                    />
                                </div>
                            </div>
                        </div>
                        
                        <div className="flex justify-end mt-8">
                            <button
                                onClick={() => setPaso(2)}
                                disabled={!cabecera.folio || !cabecera.proveedor || !cabecera.fecha_emision}
                                className="px-8 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Siguiente: Recepción de Productos ➔
                            </button>
                        </div>
                    </div>
                )}

                {/* PASO 2 */}
                {paso === 2 && (
                    <div className="animate-fade-in">
                        <div className="mb-6">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                <h3 className="text-lg font-semibold text-gray-700">Agregar Productos (Escáner, Búsqueda o Archivo)</h3>
                                <button type="button" onClick={() => setImportando(true)}
                                    className="px-3 py-2 rounded-lg border-2 border-blue-600 text-blue-700 font-bold text-sm hover:bg-blue-50 cursor-pointer">
                                    Cargar desde Excel / CSV
                                </button>
                            </div>
                            
                            <div className="relative">
                                <input 
                                    type="text"
                                    placeholder="🔍 Busca por nombre, marca, tipo o color..."
                                    className="w-full p-3 border border-gray-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white shadow-sm"
                                    value={busquedaTexto}
                                    onChange={(e) => handleBuscarPorTexto(e.target.value)}
                                />
                                
                                {sugerencias.length > 0 && (
                                    <ul className="absolute z-20 w-full bg-white border border-gray-200 rounded-lg shadow-xl mt-1 max-h-60 overflow-y-auto">
                                        {sugerencias.map((prod, idx) => (
                                            <li 
                                                key={idx}
                                                onClick={() => agregarProductoDesdeBusqueda(prod)}
                                                className="p-3 hover:bg-blue-50 cursor-pointer border-b border-gray-100 flex justify-between items-center transition-colors"
                                            >
                                                <div>
                                                    <span className="font-medium text-gray-800 block">{prod.nombre}{prod.activo === false && <span className="ml-2 text-[10px] font-bold uppercase bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded align-middle">Borrador</span>}</span>
                                                    <span className="text-xs text-gray-500">{[prod.proveedor, prod.tipo].filter(Boolean).join(' · ')}{prod.sku ? ` · SKU: ${prod.sku}` : ''}</span>
                                                </div>
                                                <span className="text-sm font-semibold text-blue-600 bg-blue-50 px-2 py-1 rounded">Agregar +</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </div>

                        <div className="border border-gray-200 rounded-lg overflow-hidden mb-6 bg-white shadow-sm">
                            <table className="w-full text-left">
                                <thead className="bg-gray-50 border-b border-gray-200">
                                    <tr>
                                        <th className="p-4 text-sm font-semibold text-gray-600">SKU / Código</th>
                                        <th className="p-4 text-sm font-semibold text-gray-600">Producto</th>
                                        <th className="p-4 text-sm font-semibold text-gray-600">Costo Unit. Neto ($)</th>
                                        <th className="p-4 text-sm font-semibold text-gray-600">Cant. Recibida</th>
                                        <th className="p-4 text-sm font-semibold text-gray-600 text-right">Subtotal</th>
                                        <th className="p-4 w-12"></th> 
                                    </tr>
                                </thead>
                                <tbody>
                                    {detalles.length === 0 ? (
                                        <tr>
                                            <td colSpan="6" className="p-12 text-center text-gray-500 bg-gray-50/50">
                                                <span className="text-4xl block mb-3">📦</span>
                                                Escanea con la pistola o usa el buscador de arriba para agregar productos...
                                            </td>
                                        </tr>
                                    ) : (
                                        detalles.map((item, index) => (
                                            <tr key={item.shopify_variant_id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors last:border-0">
                                                <td className="p-4 font-mono text-sm text-gray-500">{item.sku || <span className="italic text-gray-400">sin código</span>}</td>
                                                <td className="p-4 font-medium text-gray-800">{item.nombre}</td>
                                                <td className="p-4">
                                                    <input 
                                                        type="number" 
                                                        className="w-28 p-2 border border-gray-300 rounded focus:ring-2 focus:ring-blue-500 outline-none"
                                                        value={item.costo_unitario}
                                                        onFocus={(e) => e.target.select()} // Selecciona todo el texto al hacer clic
                                                        onKeyDown={(e) => handleInputKeyDown(e, item.shopify_variant_id, 'costo_unitario', item.costo_unitario)}
                                                        onChange={e => actualizarDetalle(item.shopify_variant_id, 'costo_unitario', e.target.value)}
                                                    />
                                                </td>
                                                <td className="p-4">
                                                    <input 
                                                        type="number" 
                                                        className="w-24 p-2 border border-gray-300 rounded focus:ring-2 focus:ring-blue-500 outline-none font-bold text-center"
                                                        value={item.cantidad}
                                                        onFocus={(e) => e.target.select()}
                                                        onKeyDown={(e) => handleInputKeyDown(e, item.shopify_variant_id, 'cantidad', item.cantidad)}
                                                        onChange={e => actualizarDetalle(item.shopify_variant_id, 'cantidad', e.target.value)}
                                                    />
                                                </td>
                                                <td className="p-4 text-right font-semibold text-gray-700">
                                                    ${(Number(item.costo_unitario) * Number(item.cantidad)).toLocaleString('es-CL')}
                                                </td>
                                                <td className="p-4 text-center">
                                                    <button
                                                        onClick={() => eliminarProducto(item.shopify_variant_id)}
                                                        className="text-red-500 hover:text-red-700 p-2 rounded-full hover:bg-red-50 transition-colors"
                                                        title="Quitar producto"
                                                    >
                                                        🗑️
                                                    </button>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        <div className="flex justify-between mt-8 pt-4 border-t border-gray-100">
                            <div className="flex gap-4">
                                <button
                                    onClick={handleCancelar}
                                    className="px-6 py-3 text-red-600 font-medium hover:bg-red-50 rounded-lg transition-colors"
                                >
                                    Cancelar Ingreso
                                </button>
                                <button
                                    onClick={() => setPaso(1)}
                                    className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg font-medium hover:bg-gray-300 transition-colors"
                                >
                                    🠔 Volver
                                </button>
                            </div>
                            <button
                                onClick={() => setPaso(3)}
                                disabled={detalles.length === 0}
                                className="px-8 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Siguiente: Cuadratura ➔
                            </button>
                        </div>
                    </div>
                )}

                {/* PASO 3 */}
                {paso === 3 && (
                    <div className="animate-fade-in max-w-2xl mx-auto">
                        <div className="bg-blue-50 rounded-xl p-8 border border-blue-100 text-center mb-8">
                            <h3 className="text-2xl font-bold text-blue-900 mb-2">Resumen de Recepción</h3>
                            <p className="text-blue-700 mb-6">Revisa que estos valores coincidan con tu factura física antes de procesar.</p>
                            
                            <div className="grid grid-cols-2 gap-4">
                                <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-100">
                                    <div className="text-sm text-gray-500 font-medium mb-1">Total Unidades Físicas</div>
                                    <div className="text-3xl font-black text-gray-800">{calcularUnidades()}</div>
                                </div>
                                <div className="bg-white p-4 rounded-lg shadow-sm border border-blue-100">
                                    <div className="text-sm text-gray-500 font-medium mb-1">Costo Neto Total</div>
                                    <div className="text-3xl font-black text-blue-600">${calcularTotal().toLocaleString('es-CL')}</div>
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-between mt-8">
                            <div className="flex gap-4">
                                <button
                                    onClick={handleCancelar}
                                    className="px-6 py-3 text-red-600 font-medium hover:bg-red-50 rounded-lg transition-colors"
                                >
                                    Cancelar Ingreso
                                        </button>
                                        <button
                                            onClick={() => setPaso(2)}
                                            disabled={!cabecera.folio || !cabecera.proveedor || !cabecera.fecha_emision}
                                            className="px-8 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                    🠔 Editar Productos
                                </button>
                            </div>
                            <button
                                onClick={handleGuardarFactura}
                                disabled={loading}
                                className="px-8 py-3 bg-green-600 text-white rounded-lg font-bold hover:bg-green-700 shadow-lg shadow-green-200 transition-all disabled:opacity-50 flex items-center gap-2"
                            >
                                {loading ? "Sincronizando..." : "✔️ Confirmar y Actualizar Shopify"}
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {codigoSinAsociar && (
                <ModalAsociarCodigo
                    codigo={codigoSinAsociar}
                    onAsociado={handleCodigoAsociado}
                    onClose={cerrarModalAsociar}
                />
            )}

            {isModalOpen && (
                <ModalNuevoProveedor 
                    onClose={() => setIsModalOpen(false)}
                    onProveedorCreado={handleProveedorCreado}
                />
            )}
        </div>
    );
}