import type { SqlDriver } from "../driver";
import { nowIso } from "../clock";
import { assertCampanaActiva } from "./campanas";
import { getAsignacion } from "./asignaciones";
import { getTasa } from "./tasas";
import { feriadosSet } from "./feriados";
import type { DepositoValido } from "@/domain/validation";
import { DomainError } from "@/domain/errors";
import { fechaDeTasa, formatFecha } from "@/domain/dates";
import { claveComparacion } from "@/domain/texto";
import { bancoCanonico, claveDuplicado, clavePosibleRepetido, claveReferenciaUnica } from "@/domain/bancos";
import { cuentaCanonica } from "@/domain/cuentasDestino";
import { bancosConocidos } from "./bancosAlias";
import { aliasCuentas } from "./cuentasAlias";

export type Deposito = {
  id: number;
  asignacionId: number;
  tasaId: number;
  fecha: string;
  banco: string;
  bancoDestino: string;
  referencia: string;
  cuentaDestino: string;
  montoBs: string;
  observaciones: string | null;
  imagenPath: string | null;
  creadoEn: string;
  actualizadoEn: string;
  uuid: string;
};
export type DepositoGuardar = DepositoValido & { imagenPath: string | null };
export type Duplicado = {
  id: number;
  asignacionId: number;
  fecha: string;
  banco: string;
  bancoDestino?: string;
  referencia: string;
  montoBs: string;
  observaciones: string | null;
  imagenPath: string | null;
  gerenteNombre: string;
  campanaNombre: string;
  campanaEstado: "activa" | "cerrada";
};

const SEL = `SELECT id, asignacion_id AS asignacionId, tasa_id AS tasaId, fecha, banco, banco_destino AS bancoDestino, referencia, cuenta_destino AS cuentaDestino,
  monto_bs AS montoBs, observaciones, imagen_path AS imagenPath, creado_en AS creadoEn, actualizado_en AS actualizadoEn, uuid FROM depositos`;

export async function getDeposito(db: SqlDriver, id: number): Promise<Deposito | null> {
  const [row] = await db.select<Deposito>(`${SEL} WHERE id = ?`, [id]);
  return row ?? null;
}

async function assertEditable(db: SqlDriver, asignacionId: number): Promise<number> {
  const a = await getAsignacion(db, asignacionId);
  if (!a) throw new DomainError("NO_ENCONTRADO", "La asignación no existe");
  await assertCampanaActiva(db, a.campanaId);
  return a.campanaId;
}

async function assertTasaDeLaFecha(db: SqlDriver, v: DepositoGuardar): Promise<void> {
  const tasa = await getTasa(db, v.tasaId);
  if (!tasa) throw new DomainError("VALIDACION", "La tasa seleccionada no existe");
  if (tasa.fecha !== v.fecha && tasa.fecha !== fechaDeTasa(v.fecha, await feriadosSet(db))) {
    throw new DomainError("VALIDACION", `La tasa es del ${formatFecha(tasa.fecha)} y el depósito del ${formatFecha(v.fecha)}`);
  }
}

/** Lo que se guarda es el nombre canónico del banco (o el escrito, si no se reconoce) y el unificado de la cuenta destino. */
async function conNombresCanonicos(db: SqlDriver, v: DepositoGuardar): Promise<DepositoGuardar> {
  const conocidos = await bancosConocidos(db);
  return {
    ...v,
    banco: bancoCanonico(v.banco, conocidos) ?? v.banco,
    bancoDestino: bancoCanonico(v.bancoDestino, conocidos) ?? v.bancoDestino,
    cuentaDestino: cuentaCanonica(v.cuentaDestino, await aliasCuentas(db)),
  };
}

/** Banco con el que se identifica el pago para duplicados: el de origen si existe (OCR), o el destino si se registró a mano / Excel. */
const bancoParaClave = (d: { banco: string; bancoDestino?: string }): string => d.banco.trim() || d.bancoDestino?.trim() || "";

/** No puede haber dos depósitos con el mismo banco y referencia (`claveDuplicado`). */
async function assertNoDuplicado(db: SqlDriver, v: DepositoGuardar, excludeId?: number): Promise<void> {
  const [d] = await findDuplicados(db, bancoParaClave(v), v.referencia, excludeId);
  if (d) {
    throw new DomainError(
      "DUPLICADO",
      `Ya existe un depósito de ${bancoParaClave(d)} con la referencia ${d.referencia} (${formatFecha(d.fecha)}, ${d.gerenteNombre}, ${d.campanaNombre})`,
    );
  }
}

/** Al consolidar, el depósito conserva el uuid y las fechas que traía de la otra instalación. */
export async function createDeposito(
  db: SqlDriver,
  asignacionId: number,
  v: DepositoGuardar,
  meta?: { uuid: string; creadoEn: string; actualizadoEn: string },
): Promise<number> {
  await assertEditable(db, asignacionId);
  await assertTasaDeLaFecha(db, v);
  v = await conNombresCanonicos(db, v);
  await assertNoDuplicado(db, v);
  const now = nowIso();
  const r = await db.execute(
    `INSERT INTO depositos (asignacion_id, tasa_id, fecha, banco, banco_destino, referencia, cuenta_destino, monto_bs, observaciones, imagen_path, creado_en, actualizado_en, uuid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [asignacionId, v.tasaId, v.fecha, v.banco, v.bancoDestino, v.referencia, v.cuentaDestino, v.montoBs, v.observaciones, v.imagenPath,
      meta?.creadoEn ?? now, meta?.actualizadoEn ?? now, meta?.uuid ?? crypto.randomUUID()],
  );
  return r.lastInsertId;
}

async function requireDeposito(db: SqlDriver, id: number): Promise<Deposito> {
  const d = await getDeposito(db, id);
  if (!d) throw new DomainError("NO_ENCONTRADO", "El depósito no existe");
  return d;
}

/** Con `meta.asignacionId` pasa el depósito a otro gerente, solo de la misma campaña. */
export async function updateDeposito(db: SqlDriver, id: number, v: DepositoGuardar, meta?: { actualizadoEn?: string; asignacionId?: number }): Promise<void> {
  const actual = await requireDeposito(db, id);
  const campanaId = await assertEditable(db, actual.asignacionId);
  if (meta?.asignacionId !== undefined && (await assertEditable(db, meta.asignacionId)) !== campanaId) {
    throw new DomainError("VALIDACION", "Los depósitos solo se pasan a un gerente de la misma campaña");
  }
  await assertTasaDeLaFecha(db, v);
  v = await conNombresCanonicos(db, v);
  // Un duplicado que ya existía (de antes de esta regla) se puede seguir editando mientras no cambie su banco o referencia.
  if (claveDuplicado(bancoParaClave(v), v.referencia) !== claveDuplicado(bancoParaClave(actual), actual.referencia)) await assertNoDuplicado(db, v, id);
  await db.execute(
    `UPDATE depositos SET tasa_id = ?, fecha = ?, banco = ?, banco_destino = ?, referencia = ?, cuenta_destino = ?, monto_bs = ?,
       observaciones = ?, imagen_path = ?, actualizado_en = ?, asignacion_id = ? WHERE id = ?`,
    [v.tasaId, v.fecha, v.banco, v.bancoDestino, v.referencia, v.cuentaDestino, v.montoBs, v.observaciones, v.imagenPath, meta?.actualizadoEn ?? nowIso(), meta?.asignacionId ?? actual.asignacionId, id],
  );
}

/** Lo que hace falta para deshacer una eliminación: las filas tal cual y los enlaces de la cola de revisión. */
export type Eliminados = { depositos: Deposito[]; cola: { id: number; depositoId: number }[] };

export const deleteDeposito = (db: SqlDriver, id: number): Promise<Eliminados> => deleteDepositos(db, [id]);

/** Elimina todos o ninguno: primero se comprueba que cada uno exista y sea editable. */
export async function deleteDepositos(db: SqlDriver, ids: number[]): Promise<Eliminados> {
  if (ids.length === 0) return { depositos: [], cola: [] };
  const depositos: Deposito[] = [];
  for (const id of ids) {
    const d = await requireDeposito(db, id);
    await assertEditable(db, d.asignacionId);
    depositos.push(d);
  }
  const marcas = ids.map(() => "?").join(", ");
  // También los uuids de la otra instalación vinculados a cada uno: así ella lo elimina aunque lo conozca por su propio uuid.
  const origen = await db.select<{ uuid: string; campanaUuid: string; asignacionUuid: string }>(
    `SELECT d.uuid, c.uuid AS campanaUuid, a.uuid AS asignacionUuid FROM depositos d
     JOIN asignaciones a ON a.id = d.asignacion_id JOIN campanas c ON c.id = a.campana_id WHERE d.id IN (${marcas})
     UNION ALL
     SELECT e.uuid_remoto, c.uuid, a.uuid FROM equivalencias e JOIN depositos d ON d.id = e.id_local
     JOIN asignaciones a ON a.id = d.asignacion_id JOIN campanas c ON c.id = a.campana_id WHERE e.tabla = 'depositos' AND d.id IN (${marcas})`,
    [...ids, ...ids],
  );
  const cola = await db.select<{ id: number; depositoId: number }>(
    `SELECT id, deposito_id AS depositoId FROM cola_depositos WHERE deposito_id IN (${marcas})`,
    ids,
  );
  await db.execute(`DELETE FROM depositos WHERE id IN (${marcas})`, ids);
  const en = nowIso();
  for (const o of origen) {
    await db.execute(
      "INSERT OR REPLACE INTO eliminaciones (uuid, tabla, campana_uuid, asignacion_uuid, eliminado_en) VALUES (?, 'depositos', ?, ?, ?)",
      [o.uuid, o.campanaUuid, o.asignacionUuid, en],
    );
  }
  return { depositos, cola };
}

/** Deshace `deleteDepositos`: vuelve a insertar las filas con su id. Todos o ninguno. */
export async function restaurarDepositos(db: SqlDriver, e: Eliminados): Promise<void> {
  for (const d of e.depositos) {
    await assertEditable(db, d.asignacionId);
    if (!(await getTasa(db, d.tasaId))) throw new DomainError("NO_ENCONTRADO", "La tasa del depósito ya no existe");
    if (await getDeposito(db, d.id)) throw new DomainError("VALIDACION", "El depósito ya fue restaurado");
  }
  const insertados: number[] = [];
  try {
    for (const d of e.depositos) {
      await db.execute(
        `INSERT INTO depositos (id, asignacion_id, tasa_id, fecha, banco, banco_destino, referencia, cuenta_destino, monto_bs, observaciones, imagen_path, creado_en, actualizado_en, uuid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [d.id, d.asignacionId, d.tasaId, d.fecha, d.banco, d.bancoDestino, d.referencia, d.cuentaDestino, d.montoBs, d.observaciones, d.imagenPath, d.creadoEn, d.actualizadoEn, d.uuid],
      );
      insertados.push(d.id);
    }
  } catch (err) {
    if (insertados.length > 0) await db.execute(`DELETE FROM depositos WHERE id IN (${insertados.map(() => "?").join(", ")})`, insertados);
    throw err;
  }
  if (e.depositos.length > 0) {
    const ids = e.depositos.map((d) => d.id);
    const marcas = ids.map(() => "?").join(", ");
    await db.execute(
      `DELETE FROM eliminaciones WHERE uuid IN (${marcas})
         OR uuid IN (SELECT uuid_remoto FROM equivalencias WHERE tabla = 'depositos' AND id_local IN (${marcas}))`,
      [...e.depositos.map((d) => d.uuid), ...ids],
    );
  }
  // El enlace de la cola es informativo: si el elemento ya no existe, no pasa nada.
  for (const c of e.cola) await db.execute("UPDATE cola_depositos SET deposito_id = ? WHERE id = ? AND deposito_id IS NULL", [c.depositoId, c.id]);
}

/** Clave de comparación: sin mayúsculas, acentos ni espacios (SQLite `lower` solo pliega ASCII). */
export { claveComparacion };

const SELECT_DUPLICADO = `SELECT d.id, d.asignacion_id AS asignacionId, d.fecha, d.banco, d.banco_destino AS bancoDestino, d.referencia, d.monto_bs AS montoBs, d.observaciones,
            d.imagen_path AS imagenPath, g.nombre AS gerenteNombre, c.nombre AS campanaNombre, c.estado AS campanaEstado
     FROM depositos d
     JOIN asignaciones a ON a.id = d.asignacion_id
     JOIN gerentes g ON g.id = a.gerente_id
     JOIN campanas c ON c.id = a.campana_id`;

/**
 * Depósitos del mismo día (de cualquier campaña) que parecen el mismo pago cuando el banco no da una referencia única
 * (Provincial): misma cédula y mismo monto. Solo es un aviso, no bloquea.
 */
export async function findPosiblesRepetidos(
  db: SqlDriver,
  d: { banco: string; referencia: string; fecha: string; montoBs: string },
  excludeId?: number,
): Promise<Duplicado[]> {
  const banco = bancoCanonico(d.banco, await bancosConocidos(db)) ?? d.banco;
  const clave = clavePosibleRepetido(banco, d.referencia, d.fecha, d.montoBs);
  if (!clave) return [];
  const rows = await db.select<Duplicado>(`${SELECT_DUPLICADO} WHERE d.fecha = ? AND d.id != ? ORDER BY d.id`, [d.fecha, excludeId ?? -1]);
  return rows.filter((r) => clavePosibleRepetido(bancoParaClave(r), r.referencia, r.fecha, r.montoBs) === clave);
}

export async function findDuplicados(db: SqlDriver, banco: string, referencia: string, excludeId?: number): Promise<Duplicado[]> {
  banco = bancoCanonico(banco, await bancosConocidos(db)) ?? banco;
  const rows = await db.select<Duplicado>(
    `${SELECT_DUPLICADO}
     WHERE d.id != ?
     ORDER BY d.fecha`,
    [excludeId ?? -1],
  );
  const clave = claveDuplicado(banco, referencia);
  if (!clave) return [];
  return rows.filter((r) => claveDuplicado(bancoParaClave(r), r.referencia) === clave);
}

/**
 * Posibles colisiones: depósitos con la misma referencia (sin ceros iniciales, excluyendo Provincial) pero en otro banco.
 * No bloquea el guardado: sirve para avisar si el mismo pago se cargó con el banco equivocado.
 */
export async function findColisionesReferencia(db: SqlDriver, banco: string, referencia: string, excludeId?: number): Promise<Duplicado[]> {
  banco = bancoCanonico(banco, await bancosConocidos(db)) ?? banco;
  const ref = claveReferenciaUnica(banco, referencia);
  if (!ref) return [];
  const dup = claveDuplicado(banco, referencia);
  const rows = await db.select<Duplicado>(
    `${SELECT_DUPLICADO}
     WHERE d.id != ?
     ORDER BY d.fecha`,
    [excludeId ?? -1],
  );
  return rows.filter((r) => {
    const b = bancoParaClave(r);
    return claveReferenciaUnica(b, r.referencia) === ref && (!dup || claveDuplicado(b, r.referencia) !== dup);
  });
}

export async function listBancosUsados(db: SqlDriver): Promise<string[]> {
  const rows = await db.select<{ banco: string }>(
    `SELECT DISTINCT banco FROM (
       SELECT trim(banco_destino) AS banco FROM depositos WHERE trim(banco_destino) <> ''
       UNION
       SELECT trim(banco) AS banco FROM depositos WHERE trim(banco) <> ''
     ) ORDER BY banco COLLATE NOCASE`,
  );
  return rows.map((r) => r.banco);
}

export async function listCuentasDestinoUsadas(db: SqlDriver): Promise<string[]> {
  const rows = await db.select<{ cuenta: string }>("SELECT DISTINCT trim(cuenta_destino) AS cuenta FROM depositos ORDER BY cuenta");
  return rows.map((r) => r.cuenta);
}

/** Cuentas destino usadas en la campaña de esa asignación (de todos sus gerentes), sin repetir ni vacías. */
export async function listCuentasDestinoDeCampana(db: SqlDriver, asignacionId: number): Promise<string[]> {
  const rows = await db.select<{ cuenta: string }>(
    `SELECT DISTINCT trim(d.cuenta_destino) AS cuenta FROM depositos d JOIN asignaciones a ON a.id = d.asignacion_id
     WHERE a.campana_id = (SELECT campana_id FROM asignaciones WHERE id = ?) AND trim(d.cuenta_destino) <> '' ORDER BY cuenta`,
    [asignacionId],
  );
  return rows.map((r) => r.cuenta);
}
