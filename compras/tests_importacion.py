"""Pruebas de la carga de facturas desde archivo (sin Django): python -m unittest compras.tests_importacion"""
import io
import unittest
from decimal import Decimal

from compras.importacion import ArchivoInvalido, _numero, emparejar, leer_archivo

CATALOGO = [
    {'id_shopify': 'v1', 'nombre': 'Spray Motta Rojo 400', 'sku': 'MOT-ROJO', 'codigo_barras': '7801234567894', 'activo': True},
    {'id_shopify': 'v2', 'nombre': 'Spray Loop 157 Sligo 400 ml', 'sku': 'LOOP-157', 'codigo_barras': '', 'activo': False},
    {'id_shopify': 'v3', 'nombre': 'Marcador Molotow', 'sku': '', 'codigo_barras': '0731299123456', 'activo': True},
]


def buscar_falso(texto, limite):
    return [i for i in CATALOGO if any(p in i['nombre'].lower() for p in texto.lower().split())][:limite]


class Numeros(unittest.TestCase):
    def test_formatos_chilenos(self):
        self.assertEqual(_numero('1.234'), Decimal('1234'))
        self.assertEqual(_numero('$ 3.600'), Decimal('3600'))
        self.assertEqual(_numero('1.234,50'), Decimal('1234.50'))
        self.assertEqual(_numero('2,5'), Decimal('2.5'))
        self.assertEqual(_numero(12.0), Decimal('12.0'))
        self.assertIsNone(_numero('abc'))


class LeerCsv(unittest.TestCase):
    def test_csv_con_punto_y_coma_titulos_y_filas_extra(self):
        texto = ("Factura 15480;;;;\n"
                 "Código de barras;Descripción;Cant.;Precio unitario\n"
                 "7801234567894;Spray Motta Rojo;12;$ 2.100\n"
                 ";;;\n"
                 ";Spray Loop Sligo;6;2.300\n"
                 ";TOTAL;;27.000\n").encode('utf-8')
        filas = leer_archivo('factura.csv', texto)
        self.assertEqual(len(filas), 2)   # ignora la fila vacía y la de TOTAL
        self.assertEqual(filas[0]['codigo_barras'], '7801234567894')
        self.assertEqual(filas[0]['cantidad'], 12)
        self.assertEqual(filas[0]['costo_unitario'], 2100)
        self.assertEqual(filas[1]['nombre'], 'Spray Loop Sligo')

    def test_latin1_y_coma(self):
        texto = "sku,producto,cantidad,costo\nLOOP-157,Pintura Sligo,3,2300\n".encode('cp1252')
        filas = leer_archivo('f.csv', texto)
        self.assertEqual(filas[0]['sku'], 'LOOP-157')

    def test_codigo_danado_por_excel(self):
        filas = leer_archivo('f.csv', b"codigo;cantidad\n7,31299E+11;2\n")
        self.assertIn('dañado', filas[0]['error'])

    def test_cantidad_invalida(self):
        filas = leer_archivo('f.csv', b"sku;cantidad\nX;0\nY;1,5\n")
        self.assertTrue(all(f['error'] for f in filas))

    def test_sin_titulos(self):
        with self.assertRaises(ArchivoInvalido):
            leer_archivo('f.csv', b"a;b\n1;2\n")

    def test_formato_no_soportado(self):
        with self.assertRaises(ArchivoInvalido):
            leer_archivo('f.pdf', b"%PDF")


class LeerExcel(unittest.TestCase):
    def test_xlsx_con_codigo_numerico(self):
        from openpyxl import Workbook
        libro = Workbook()
        hoja = libro.active
        hoja.append(['Proveedor X'])
        hoja.append(['EAN', 'Producto', 'Cantidad', 'Costo'])
        hoja.append([7801234567894, 'Spray Motta Rojo', 10, 2100.0])
        archivo = io.BytesIO()
        libro.save(archivo)
        filas = leer_archivo('factura.xlsx', archivo.getvalue())
        self.assertEqual(filas[0]['codigo_barras'], '7801234567894')
        self.assertEqual(filas[0]['cantidad'], 10)


class Emparejar(unittest.TestCase):
    def test_estados(self):
        filas = leer_archivo('f.csv', ("codigo;sku;producto;cantidad\n"
                                       "7801234567894;;;2\n"            # por código
                                       ";loop-157;;3\n"                 # por SKU (sin importar mayúsculas)
                                       "731299123456;;;1\n"             # UPC de 12 dígitos = EAN con 0
                                       ";;Marcador nuevo;4\n"           # sugerido por nombre
                                       ";;Zzz inexistente;1\n").encode())
        emparejar(filas, CATALOGO, buscar_falso)
        self.assertEqual([f['estado'] for f in filas],
                         ['ENCONTRADO', 'ENCONTRADO', 'ENCONTRADO', 'SUGERIDO', 'NO_ENCONTRADO'])
        self.assertEqual(filas[1]['producto']['id_shopify'], 'v2')   # borrador incluido
        self.assertEqual(filas[2]['producto']['id_shopify'], 'v3')
        self.assertEqual(filas[3]['candidatos'][0]['id_shopify'], 'v3')


if __name__ == '__main__':
    unittest.main()
