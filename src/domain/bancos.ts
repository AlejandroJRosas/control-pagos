import Decimal from "decimal.js";
import { claveComparacion, claveReferencia } from "./texto";

export const BANCOS_SUGERIDOS = [
  "100% Banco",
  "Activo",
  "Bancamiga",
  "Bancaribe",
  "Banco del Tesoro",
  "Banco Digital de los Trabajadores",
  "Bancrecer",
  "Banesco",
  "Banfanb",
  "Banplus",
  "BFC",
  "Bicentenario",
  "Caroní",
  "BNC",
  "Del Sur",
  "Exterior",
  "Mercantil",
  "Mi Banco",
  "Plaza",
  "Provincial",
  "R4",
  "Sofitasa",
  "Venezolano de Crédito",
  "Venezuela",
];

/** Códigos SUDEBAN de 4 dígitos (los primeros 4 de una cuenta bancaria venezolana) → nombre canónico en `BANCOS_SUGERIDOS`. */
export const BANCOS_POR_CODIGO: Record<string, string> = {
  "0102": "Venezuela",
  "0104": "Venezolano de Crédito",
  "0105": "Mercantil",
  "0108": "Provincial",
  "0114": "Bancaribe",
  "0115": "Exterior",
  "0128": "Caroní",
  "0134": "Banesco",
  "0137": "Sofitasa",
  "0138": "Plaza",
  "0151": "BFC",
  "0156": "100% Banco",
  "0157": "Del Sur",
  "0163": "Banco del Tesoro",
  "0168": "Bancrecer",
  "0169": "R4",
  "0171": "Activo",
  "0172": "Bancamiga",
  "0174": "Banplus",
  "0175": "Banco Digital de los Trabajadores",
  "0177": "Banfanb",
  "0191": "BNC",
};

/** Banco a partir de su código SUDEBAN de 4 dígitos (o de un número de cuenta que empiece por él). */
export function bancoPorCodigo(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const m = /(?<!\d)(01\d{2})/.exec(texto);
  return m ? (BANCOS_POR_CODIGO[m[1]] ?? null) : null;
}

export function sugerenciasBancos(usados: string[]): string[] {
  const porClave = new Map<string, string>();
  for (const b of [...BANCOS_SUGERIDOS, ...usados]) {
    const clave = b.trim().toLowerCase();
    if (clave && !porClave.has(clave)) porClave.set(clave, b.trim());
  }
  return [...porClave.values()].sort((a, b) => a.localeCompare(b, "es"));
}

/** Otros nombres con que se escribe un banco → su nombre en `BANCOS_SUGERIDOS`. */
const ALIAS: Record<string, string> = {
  BDV: "Venezuela",
  "Banco de Venezuela": "Venezuela",
  "Banco Venezuela": "Venezuela",
  "Banco Mercantil": "Mercantil",
  "Mercantil Banco": "Mercantil",
  "Banesco Banco Universal": "Banesco",
  "Banco Banesco": "Banesco",
  "Banco Nacional de Crédito": "BNC",
  "BBVA Provincial": "Provincial",
  "Banco Provincial": "Provincial",
  Tesoro: "Banco del Tesoro",
  "Banco Bicentenario": "Bicentenario",
  "Banco Caroní": "Caroní",
  "Banco Exterior": "Exterior",
  "Banco Activo": "Activo",
  "Banco Plaza": "Plaza",
  BDT: "Banco Digital de los Trabajadores",
  "Digital de los Trabajadores": "Banco Digital de los Trabajadores",
};

const CANONICO = new Map(Object.entries(ALIAS).map(([alias, banco]) => [claveComparacion(alias), claveComparacion(banco)]));

/** Clave para comparar bancos: sin mayúsculas, acentos ni espacios, y con los alias conocidos unificados ("BDV" = "Venezuela"). */
export function claveBanco(banco: string): string {
  const k = claveComparacion(banco);
  return CANONICO.get(k) ?? k;
}

/** Bancos conocidos que el usuario recordó: `claveComparacion` del nombre escrito → nombre del banco. */
export type BancosConocidos = ReadonlyMap<string, string>;

/**
 * Nombre canónico de un banco: el de `BANCOS_SUGERIDOS` (o el destino de un alias), o el recordado en `conocidos`.
 * `null` si no se reconoce o está vacío.
 */
export function bancoCanonico(nombre: string, conocidos: BancosConocidos = new Map()): string | null {
  const k = claveComparacion(nombre);
  if (!k) return null;
  for (const b of [...BANCOS_SUGERIDOS, ...Object.values(ALIAS)]) if (claveComparacion(b) === k) return b;
  for (const [alias, banco] of Object.entries(ALIAS)) if (claveComparacion(alias) === k) return banco;
  return conocidos.get(k) ?? null;
}

const SUFIJOS_BANCO = /\b(banco\s+universal|banco\s+microfinanciero|banco\s+comercial|s\.?\s*a\.?\s*c\.?\s*a\.?|c\.?\s*a\.?|s\.?\s*a\.?)\b/gi;

/** Extrae el nombre canónico de un banco a partir de un texto OCR (código SUDEBAN, razón social o nombre parcial). */
export function bancoDesdeTexto(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const porCod = bancoPorCodigo(texto);
  if (porCod) return porCod;
  const directo = bancoCanonico(texto);
  if (directo) return directo;
  const limpio = texto.replace(SUFIJOS_BANCO, " ").replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ%\s]/g, " ").replace(/\s+/g, " ").trim();
  if (limpio) {
    const canon = bancoCanonico(limpio);
    if (canon) return canon;
  }
  const clave = claveComparacion(texto);
  if (!clave) return null;
  const candidatos: [string, string][] = [
    ...BANCOS_SUGERIDOS.map((b): [string, string] => [claveComparacion(b), b]),
    ...Object.entries(ALIAS).map(([a, b]): [string, string] => [claveComparacion(a), b]),
  ]
    .filter(([k]) => k.length >= 3)
    .sort((a, b) => b[0].length - a[0].length);
  for (const [k, b] of candidatos) {
    if (clave.includes(k)) return b;
  }
  return null;
}

/** Bancos cuya referencia no identifica un pago (el Provincial entrega la cédula): no tienen clave de duplicado. */
export const BANCOS_SIN_REFERENCIA_UNICA = ["Provincial"];

export function sinReferenciaUnica(banco: string): boolean {
  const k = claveBanco(banco);
  return BANCOS_SIN_REFERENCIA_UNICA.some((b) => claveBanco(b) === k);
}

/** Cédula de la referencia del Provincial para comparar: solo los dígitos, sin ceros iniciales ("V-12.345.678" = "12345678"). */
export function claveCedula(referencia: string): string {
  return referencia.replace(/\D/g, "").replace(/^0+/, "");
}

/** Clave de "posible repetido" del Provincial: cédula (`claveCedula`), fecha y monto. Vacía si no aplica. */
export function clavePosibleRepetido(banco: string, referencia: string, fecha: string, montoBs: string): string {
  if (!sinReferenciaUnica(banco) || !fecha) return "";
  const cedula = claveCedula(referencia);
  if (!cedula) return "";
  let monto: string;
  try {
    monto = new Decimal(montoBs).toFixed();
  } catch {
    return "";
  }
  return `${cedula}\u001f${fecha}\u001f${monto}`;
}

/** Clave de duplicado por banco y referencia; vacía si falta alguno o el banco no tiene referencia única. */
export function claveDuplicado(banco: string, referencia: string): string {
  if (sinReferenciaUnica(banco)) return "";
  const b = claveBanco(banco);
  const r = claveReferencia(referencia);
  return b && r ? `${b}\u001f${r}` : "";
}

/** Clave de referencia sola (sin ceros iniciales) para detectar posibles colisiones en otro banco; vacía en el Provincial. */
export function claveReferenciaUnica(banco: string, referencia: string): string {
  if (sinReferenciaUnica(banco)) return "";
  return claveReferencia(referencia);
}
