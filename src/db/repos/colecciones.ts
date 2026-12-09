import Decimal from "decimal.js";
import type { SqlDriver } from "../driver";
import { nowIso } from "../clock";
import { assertCampanaActiva } from "./campanas";
import { getAsignacion } from "./asignaciones";
import { calcularFactura, type Coleccion, type ColeccionValida, type FacturaItem } from "@/domain/colecciones";
import { DomainError } from "@/domain/errors";
import { claveComparacion } from "@/domain/texto";

const SEL_COL = "SELECT id, campana_id AS campanaId, nombre, precio_usd AS precioUsd FROM colecciones";

export async function listColecciones(db: SqlDriver, campanaId: number): Promise<Coleccion[]> {
  return db.select<Coleccion>(`${SEL_COL} WHERE campana_id = ? ORDER BY nombre COLLATE NOCASE, id`, [campanaId]);
}

export async function listFacturaItemsCampana(db: SqlDriver, campanaId: number): Promise<FacturaItem[]> {
  return db.select<FacturaItem>(
    `SELECT fi.asignacion_id AS asignacionId, fi.coleccion_id AS coleccionId, fi.cantidad
     FROM factura_items fi
     JOIN asignaciones a ON a.id = fi.asignacion_id
     WHERE a.campana_id = ?`,
    [campanaId],
  );
}

export async function listFacturaItemsAsignacion(db: SqlDriver, asignacionId: number): Promise<FacturaItem[]> {
  return db.select<FacturaItem>(
    `SELECT asignacion_id AS asignacionId, coleccion_id AS coleccionId, cantidad
     FROM factura_items
     WHERE asignacion_id = ?`,
    [asignacionId],
  );
}

async function requireColeccion(db: SqlDriver, id: number): Promise<Coleccion> {
  const [c] = await db.select<Coleccion>(`${SEL_COL} WHERE id = ?`, [id]);
  if (!c) throw new DomainError("NO_ENCONTRADO", "La colección no existe");
  return c;
}

async function assertNombreUnico(db: SqlDriver, campanaId: number, nombre: string, excluirId?: number): Promise<void> {
  const clave = claveComparacion(nombre);
  const existentes = await listColecciones(db, campanaId);
  if (existentes.some((c) => c.id !== excluirId && claveComparacion(c.nombre) === clave)) {
    throw new DomainError("DUPLICADO", "Ya existe una colección con ese nombre en esta campaña");
  }
}

export async function createColeccion(db: SqlDriver, campanaId: number, v: ColeccionValida): Promise<number> {
  await assertCampanaActiva(db, campanaId);
  await assertNombreUnico(db, campanaId, v.nombre);
  const now = nowIso();
  const r = await db.execute(
    "INSERT INTO colecciones (campana_id, nombre, precio_usd, uuid, creado_en, actualizado_en) VALUES (?, ?, ?, ?, ?, ?)",
    [campanaId, v.nombre, v.precioUsd, crypto.randomUUID(), now, now],
  );
  return r.lastInsertId;
}

/**
 * Actualiza nombre y precio de una colección. Si cambia el precio, recalcula el saldo USD de todos los gerentes
 * que tienen esta colección en su factura.
 */
export async function updateColeccion(db: SqlDriver, id: number, v: ColeccionValida): Promise<{ actualizados: number }> {
  const actual = await requireColeccion(db, id);
  await assertCampanaActiva(db, actual.campanaId);
  await assertNombreUnico(db, actual.campanaId, v.nombre, id);
  const now = nowIso();
  const precioCambio = !new Decimal(actual.precioUsd).eq(v.precioUsd);
  await db.execute("UPDATE colecciones SET nombre = ?, precio_usd = ?, actualizado_en = ? WHERE id = ?", [v.nombre, v.precioUsd, now, id]);
  if (!precioCambio) return { actualizados: 0 };

  const afectadas = await db.select<{ asignacionId: number }>(
    "SELECT DISTINCT asignacion_id AS asignacionId FROM factura_items WHERE coleccion_id = ?",
    [id],
  );
  if (afectadas.length === 0) return { actualizados: 0 };

  const colecciones = await listColecciones(db, actual.campanaId);
  for (const { asignacionId } of afectadas) {
    const items = await listFacturaItemsAsignacion(db, asignacionId);
    const { totalUsd } = calcularFactura(colecciones, items);
    await db.execute("UPDATE asignaciones SET saldo_usd = ?, actualizado_en = ? WHERE id = ?", [totalUsd, now, asignacionId]);
  }
  return { actualizados: afectadas.length };
}

export async function deleteColeccion(db: SqlDriver, id: number): Promise<void> {
  const actual = await requireColeccion(db, id);
  await assertCampanaActiva(db, actual.campanaId);
  const [{ n }] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM factura_items WHERE coleccion_id = ?", [id]);
  if (n > 0) {
    throw new DomainError(
      "VALIDACION",
      `No se puede eliminar: está en la factura de ${n === 1 ? "1 gerente" : `${n} gerentes`}`,
    );
  }
  await db.execute("DELETE FROM colecciones WHERE id = ?", [id]);
}

/**
 * Asigna o actualiza la factura por colecciones de un gerente en la campaña y actualiza su saldo a pagar (USD)
 * con el total calculado. Si falla a medias, revierte los ítems y el saldo anteriores.
 */
export async function guardarFacturaAsignacion(
  db: SqlDriver,
  asignacionId: number,
  items: { coleccionId: number; cantidad: number }[],
): Promise<string> {
  const a = await getAsignacion(db, asignacionId);
  if (!a) throw new DomainError("NO_ENCONTRADO", "La asignación no existe");
  await assertCampanaActiva(db, a.campanaId);

  const limpios = items.filter((i) => i.cantidad > 0);
  if (limpios.length === 0) {
    throw new DomainError("VALIDACION", "Elige al menos una colección con cantidad mayor que 0");
  }
  const colecciones = await listColecciones(db, a.campanaId);
  const validas = new Set(colecciones.map((c) => c.id));
  for (const it of limpios) {
    if (!Number.isInteger(it.cantidad) || it.cantidad <= 0) {
      throw new DomainError("VALIDACION", "Las cantidades deben ser enteros mayores que 0");
    }
    if (!validas.has(it.coleccionId)) {
      throw new DomainError("VALIDACION", "La colección no pertenece a esta campaña");
    }
  }

  const { totalUsd } = calcularFactura(colecciones, limpios);
  const previos = await listFacturaItemsAsignacion(db, asignacionId);
  try {
    await db.execute("DELETE FROM factura_items WHERE asignacion_id = ?", [asignacionId]);
    for (const it of limpios) {
      await db.execute("INSERT INTO factura_items (asignacion_id, coleccion_id, cantidad) VALUES (?, ?, ?)", [
        asignacionId,
        it.coleccionId,
        it.cantidad,
      ]);
    }
    await db.execute("UPDATE asignaciones SET saldo_usd = ?, actualizado_en = ? WHERE id = ?", [totalUsd, nowIso(), asignacionId]);
    return totalUsd;
  } catch (e) {
    await db.execute("DELETE FROM factura_items WHERE asignacion_id = ?", [asignacionId]).catch(() => {});
    for (const p of previos) {
      await db
        .execute("INSERT INTO factura_items (asignacion_id, coleccion_id, cantidad) VALUES (?, ?, ?)", [asignacionId, p.coleccionId, p.cantidad])
        .catch(() => {});
    }
    throw e;
  }
}

/** Cambia a saldo manual: quita los ítems de factura de la asignación y guarda el saldo escrito. */
export async function limpiarFacturaAsignacion(db: SqlDriver, asignacionId: number, saldoUsd: string): Promise<void> {
  const a = await getAsignacion(db, asignacionId);
  if (!a) throw new DomainError("NO_ENCONTRADO", "La asignación no existe");
  await assertCampanaActiva(db, a.campanaId);
  const previos = await listFacturaItemsAsignacion(db, asignacionId);
  try {
    await db.execute("DELETE FROM factura_items WHERE asignacion_id = ?", [asignacionId]);
    await db.execute("UPDATE asignaciones SET saldo_usd = ?, actualizado_en = ? WHERE id = ?", [saldoUsd, nowIso(), asignacionId]);
  } catch (e) {
    for (const p of previos) {
      await db
        .execute("INSERT OR IGNORE INTO factura_items (asignacion_id, coleccion_id, cantidad) VALUES (?, ?, ?)", [asignacionId, p.coleccionId, p.cantidad])
        .catch(() => {});
    }
    throw e;
  }
}
