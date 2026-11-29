"""
Carga del detalle de una factura de compra desde un archivo (Excel o CSV).

1. `leer_archivo` lee las filas: reconoce las columnas por su título (en
   cualquier orden y con nombres habituales: "Código", "EAN", "SKU",
   "Descripción", "Cant.", "Precio unitario"…), aunque la tabla no empiece en
   la primera fila.
2. `emparejar` busca cada fila en el catálogo de Shopify (incluye borradores):
   por código de barras, luego por SKU y, si no, sugiere productos por nombre
   para que el administrador elija.

Funciones puras (sin Django) para poder probarlas: ver tests_importacion.py.
"""
import csv
import io
import re
import unicodedata
from decimal import Decimal, InvalidOperation

MAX_FILAS = 1000
MAX_BYTES = 3 * 1024 * 1024

# Títulos de columna aceptados (ya normalizados: minúsculas, sin tildes ni signos)
SINONIMOS = {
    'codigo_barras': ['codigo de barras', 'codigo barras', 'cod barras', 'cod barra', 'codigo barra', 'barcode',
                      'ean', 'ean13', 'upc', 'gtin', 'codigo'],
    'sku': ['sku', 'codigo interno', 'cod interno', 'referencia', 'ref', 'cod producto', 'codigo producto',
            'cod art', 'articulo', 'cod'],
    'nombre': ['producto', 'descripcion', 'nombre', 'detalle', 'item', 'glosa', 'nombre producto'],
    'cantidad': ['cantidad', 'cant', 'qty', 'unidades', 'uds', 'un', 'q'],
    'costo_unitario': ['costo unitario', 'costo', 'precio unitario', 'p unitario', 'valor unitario', 'precio',
                       'neto unitario', 'precio neto', 'valor', 'unitario', 'pu'],
}


class ArchivoInvalido(Exception):
    pass


def _normalizar(texto):
    texto = unicodedata.normalize('NFKD', str(texto or '')).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9]+', ' ', texto)).strip()


def _columna_de(titulo):
    """Campo al que corresponde un título de columna, o None."""
    t = _normalizar(titulo)
    if not t:
        return None
    for campo, nombres in SINONIMOS.items():      # coincidencia exacta primero
        if t in nombres:
            return campo
    for campo, nombres in SINONIMOS.items():      # luego "empieza con" (ej. "cantidad recibida")
        if any(len(n) > 3 and t.startswith(n) for n in nombres):
            return campo
    return None


def _numero(valor):
    """Número desde texto chileno ('1.234', '3.600,50', '$ 4.990') o desde Excel (float). None si no es número."""
    if valor is None or valor == '':
        return None
    if isinstance(valor, (int, float, Decimal)):
        return Decimal(str(valor))
    texto = re.sub(r'[^\d,.\-]', '', str(valor))
    if not texto:
        return None
    if ',' in texto and '.' in texto:               # 1.234,50
        texto = texto.replace('.', '').replace(',', '.')
    elif ',' in texto:                              # 3,5 ó 1,234 (raro): coma = decimal
        texto = texto.replace(',', '.')
    elif texto.count('.') > 1 or re.fullmatch(r'-?\d{1,3}\.\d{3}', texto):   # 1.234 / 1.234.567: miles
        texto = texto.replace('.', '')
    try:
        return Decimal(texto)
    except InvalidOperation:
        return None


def _codigo(valor):
    """Código de barras como texto. Excel suele guardarlo como número (7801234567890.0)."""
    if valor is None:
        return ''
    if isinstance(valor, float) and valor.is_integer():
        return str(int(valor))
    if isinstance(valor, int):
        return str(valor)
    return str(valor).strip()


def _filas_csv(contenido):
    for codificacion in ('utf-8-sig', 'cp1252', 'latin-1'):
        try:
            texto = contenido.decode(codificacion)
            break
        except UnicodeDecodeError:
            continue
    muestra = texto[:5000]
    try:
        dialecto = csv.Sniffer().sniff(muestra, delimiters=';,\t|')
        separador = dialecto.delimiter
    except csv.Error:
        separador = ';' if muestra.count(';') > muestra.count(',') else ','
    return list(csv.reader(io.StringIO(texto), delimiter=separador))


def _filas_excel(contenido):
    try:
        from openpyxl import load_workbook
    except ImportError as e:                         # pragma: no cover
        raise ArchivoInvalido("El servidor no puede leer Excel (falta openpyxl).") from e
    try:
        libro = load_workbook(io.BytesIO(contenido), read_only=True, data_only=True)
    except Exception as e:
        raise ArchivoInvalido("No se pudo abrir el Excel. Guárdalo como .xlsx (o CSV) e intenta de nuevo.") from e
    hoja = libro.worksheets[0]
    filas = [list(f) for f in hoja.iter_rows(values_only=True)]
    libro.close()
    return filas


def leer_archivo(nombre_archivo, contenido):
    """
    Devuelve una lista de filas: {'fila', 'codigo_barras', 'sku', 'nombre', 'cantidad', 'costo_unitario', 'error'}.
    Lanza ArchivoInvalido si el archivo no se puede leer o no tiene las columnas mínimas.
    """
    if len(contenido) > MAX_BYTES:
        raise ArchivoInvalido("El archivo es muy grande (máximo 3 MB).")
    extension = (nombre_archivo or '').lower().rsplit('.', 1)[-1]
    if extension in ('xlsx', 'xlsm'):
        filas = _filas_excel(contenido)
    elif extension in ('csv', 'txt'):
        filas = _filas_csv(contenido)
    elif extension == 'xls':
        raise ArchivoInvalido("Los Excel antiguos (.xls) no se pueden leer: guárdalo como .xlsx o CSV.")
    else:
        raise ArchivoInvalido("Formato no soportado: sube un Excel (.xlsx) o un CSV.")

    # Fila de títulos: la primera (de las 15 primeras) que tenga cantidad y algo para identificar el producto
    columnas, inicio = None, None
    for i, fila in enumerate(filas[:15]):
        mapa = {}
        for j, celda in enumerate(fila):
            campo = _columna_de(celda)
            if campo and campo not in mapa:
                mapa[campo] = j
        if 'cantidad' in mapa and ({'codigo_barras', 'sku', 'nombre'} & mapa.keys()):
            columnas, inicio = mapa, i + 1
            break
    if columnas is None:
        raise ArchivoInvalido("No se encontraron los títulos de columna. El archivo necesita al menos "
                              "'Cantidad' y una de: 'Código de barras', 'SKU' o 'Producto'. "
                              "Puedes descargar la plantilla.")

    def celda(fila, campo):
        j = columnas.get(campo)
        return fila[j] if j is not None and j < len(fila) else None

    resultado = []
    for numero, fila in enumerate(filas[inicio:], start=inicio + 1):
        if not any(c not in (None, '') and str(c).strip() for c in fila):
            continue                                   # fila vacía
        codigo = _codigo(celda(fila, 'codigo_barras'))
        sku = str(celda(fila, 'sku') or '').strip()
        nombre = str(celda(fila, 'nombre') or '').strip()
        if not (codigo or sku or nombre):
            continue                                   # p. ej. fila de totales
        cantidad = _numero(celda(fila, 'cantidad'))
        if cantidad is None and not (codigo or sku):
            continue                                   # líneas de texto: "TOTAL", "IVA", observaciones…
        costo = _numero(celda(fila, 'costo_unitario'))
        error = ''
        if re.search(r'\d[.,]\d+e\+?\d+', codigo.lower()):
            error = f"Código de barras dañado por Excel ({codigo}): búscalo a mano."
            codigo = ''
        elif cantidad is None or cantidad <= 0 or cantidad != cantidad.to_integral_value():
            error = "Cantidad inválida (debe ser un número entero mayor a 0)."
        resultado.append({
            'fila': numero,
            'codigo_barras': codigo,
            'sku': sku,
            'nombre': nombre,
            'cantidad': int(cantidad) if cantidad is not None and not error else None,
            'costo_unitario': float(costo) if costo is not None and costo >= 0 else 0,
            'error': error,
        })
        if len(resultado) > MAX_FILAS:
            raise ArchivoInvalido(f"El archivo tiene más de {MAX_FILAS} productos.")
    if not resultado:
        raise ArchivoInvalido("El archivo no tiene productos debajo de los títulos.")
    return resultado


def _variantes_codigo(codigo):
    variantes = [codigo]
    if re.fullmatch(r'\d{12}', codigo):
        variantes.append('0' + codigo)
    if re.fullmatch(r'0\d{12}', codigo):
        variantes.append(codigo[1:])
    return variantes


def emparejar(filas, items, buscar_por_nombre):
    """
    Agrega a cada fila 'estado' y 'producto' / 'candidatos':
      ENCONTRADO  → 'producto' (por código de barras o SKU exacto)
      SUGERIDO    → 'candidatos' (hasta 5, por nombre; el administrador elige)
      NO_ENCONTRADO / ERROR
    items: productos del catálogo (incluye borradores). buscar_por_nombre(texto, limite) → lista de productos.
    """
    por_codigo, por_sku = {}, {}
    for item in items:
        if item.get('codigo_barras'):
            por_codigo.setdefault(item['codigo_barras'].strip(), item)
        if item.get('sku'):
            por_sku.setdefault(item['sku'].strip().lower(), item)

    for fila in filas:
        fila['producto'], fila['candidatos'] = None, []
        if fila['error']:
            fila['estado'] = 'ERROR'
            continue
        producto = None
        for variante in _variantes_codigo(fila['codigo_barras']) if fila['codigo_barras'] else []:
            producto = por_codigo.get(variante)
            if producto:
                break
        if not producto and fila['sku']:
            producto = por_sku.get(fila['sku'].lower()) or por_codigo.get(fila['sku'])
        if producto:
            fila['estado'], fila['producto'] = 'ENCONTRADO', producto
            continue
        texto = fila['nombre'] or fila['sku'] or fila['codigo_barras']
        fila['candidatos'] = buscar_por_nombre(texto, 5) if texto else []
        fila['estado'] = 'SUGERIDO' if fila['candidatos'] else 'NO_ENCONTRADO'
    return filas
