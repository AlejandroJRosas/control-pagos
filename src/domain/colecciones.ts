import Decimal from "decimal.js";
import { parseMonto } from "./money";
import type { Result } from "./validation";

export type Coleccion = {
  id: number;
  campanaId: number;
  nombre: string;
  precioUsd: string;
};

export type ColeccionDraft = {
  nombre: string;
  precioUsd: string;
};

export type ColeccionValida = {
  nombre: string;
  precioUsd: string;
};

export type FacturaItem = {
  asignacionId: number;
  coleccionId: number;
  cantidad: number;
};

export type FacturaLinea = {
  coleccionId: number;
  nombre: string;
  precioUsd: string;
  cantidad: number;
  subtotalUsd: string;
};

export type FacturaDetalle = {
  lineas: FacturaLinea[];
  unidades: number;
  totalUsd: string;
};

export type ColeccionResumen = Coleccion & {
  gerentes: number;
  unidades: number;
  totalUsd: string;
};

export function validateColeccion(d: ColeccionDraft): Result<ColeccionValida, keyof ColeccionDraft> {
  const errors: Partial<Record<keyof ColeccionDraft, string>> = {};
  if (!d.nombre.trim()) errors.nombre = "Indica el nombre (unidad de negocio)";
  const parsed = parseMonto(d.precioUsd);
  const precio = parsed !== null && new Decimal(parsed).gt(0) ? parsed : null;
  if (!precio) errors.precioUsd = "Precio inválido (debe ser mayor que 0)";
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: { nombre: d.nombre.trim(), precioUsd: precio as string } };
}

/** Interpreta una cantidad entera no negativa (vacío = 0). Devuelve null si no es un entero válido. */
export function parseCantidad(raw: string): number | null {
  const s = raw.trim();
  if (s === "") return 0;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

export function subtotalColeccion(precioUsd: string, cantidad: number): string {
  return new Decimal(precioUsd).mul(cantidad).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Calcula el detalle y total USD de una factura a partir de las colecciones de la campaña y las cantidades elegidas. */
export function calcularFactura(
  colecciones: Coleccion[],
  cantidades: Map<number, number> | readonly { coleccionId: number; cantidad: number }[],
): FacturaDetalle {
  const mapa = cantidades instanceof Map ? cantidades : new Map(cantidades.map((i) => [i.coleccionId, i.cantidad]));
  const lineas: FacturaLinea[] = [];
  let unidades = 0;
  let total = new Decimal(0);
  for (const c of colecciones) {
    const cantidad = mapa.get(c.id) ?? 0;
    if (cantidad <= 0) continue;
    const subtotalUsd = subtotalColeccion(c.precioUsd, cantidad);
    lineas.push({ coleccionId: c.id, nombre: c.nombre, precioUsd: c.precioUsd, cantidad, subtotalUsd });
    unidades += cantidad;
    total = total.plus(subtotalUsd);
  }
  return { lineas, unidades, totalUsd: total.toFixed(2) };
}

/** Valida las cantidades escritas en el formulario de factura: enteros ≥ 0 y al menos una colección con cantidad > 0. */
export function validateFacturaItems(
  items: { coleccionId: number; cantidad: string }[],
): Result<{ coleccionId: number; cantidad: number }[], "items"> {
  const elegidos: { coleccionId: number; cantidad: number }[] = [];
  for (const item of items) {
    const n = parseCantidad(item.cantidad);
    if (n === null) return { ok: false, errors: { items: "Las cantidades deben ser números enteros sin decimales" } };
    if (n > 0) elegidos.push({ coleccionId: item.coleccionId, cantidad: n });
  }
  if (elegidos.length === 0) return { ok: false, errors: { items: "Elige al menos una colección con cantidad mayor que 0" } };
  return { ok: true, value: elegidos };
}

/** Resume cuántas unidades, gerentes y total USD tiene cada colección en la campaña. */
export function resumenColecciones(colecciones: Coleccion[], items: FacturaItem[]): ColeccionResumen[] {
  const porCol = new Map<number, { gerentes: Set<number>; unidades: number; total: Decimal }>();
  const precios = new Map(colecciones.map((c) => [c.id, c.precioUsd]));
  for (const it of items) {
    const precio = precios.get(it.coleccionId);
    if (!precio || it.cantidad <= 0) continue;
    const acc = porCol.get(it.coleccionId) ?? { gerentes: new Set<number>(), unidades: 0, total: new Decimal(0) };
    acc.gerentes.add(it.asignacionId);
    acc.unidades += it.cantidad;
    acc.total = acc.total.plus(subtotalColeccion(precio, it.cantidad));
    porCol.set(it.coleccionId, acc);
  }
  return colecciones.map((c) => {
    const acc = porCol.get(c.id);
    return {
      ...c,
      gerentes: acc?.gerentes.size ?? 0,
      unidades: acc?.unidades ?? 0,
      totalUsd: (acc?.total ?? new Decimal(0)).toFixed(2),
    };
  });
}

export function totalesColecciones(resumenes: ColeccionResumen[]): { unidades: number; totalUsd: string } {
  let unidades = 0;
  let total = new Decimal(0);
  for (const r of resumenes) {
    unidades += r.unidades;
    total = total.plus(r.totalUsd);
  }
  return { unidades, totalUsd: total.toFixed(2) };
}
