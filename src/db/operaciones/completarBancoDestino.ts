import type { SqlDriver } from "../driver";
import { nowIso } from "../clock";
import { bancosConocidos } from "../repos/bancosAlias";
import { bancoCanonico, bancoPorCodigo } from "@/domain/bancos";

export type PendienteBancoDestino = {
  id: number;
  cuentaDestino: string;
  imagenPath: string | null;
};

export type ResumenPendientesBancoDestino = {
  /** Total de depósitos sin banco destino. */
  total: number;
  /** Los que tienen número de cuenta con código SUDEBAN o comprobante guardado para intentar leer. */
  recuperables: number;
};

export type ProgresoBancoDestino = {
  procesados: number;
  total: number;
  actualizados: number;
  sinDato: number;
  errores: number;
  cancelado: boolean;
};

export type DepsCompletarBancoDestino = {
  leerImagen: (path: string) => Promise<Blob>;
  extraerBancoDestino: (blob: Blob) => Promise<string | null>;
  onProgreso?: (p: ProgresoBancoDestino) => void;
  signal?: AbortSignal;
};

/** Depósitos que todavía no tienen banco destino (p. ej. registrados antes de agregar la columna). */
export async function listDepositosSinBancoDestino(db: SqlDriver): Promise<PendienteBancoDestino[]> {
  return db.select<PendienteBancoDestino>(
    `SELECT id, cuenta_destino AS cuentaDestino, imagen_path AS imagenPath
     FROM depositos
     WHERE trim(banco_destino) = ''
     ORDER BY id`,
  );
}

/** Cuántos depósitos faltan por banco destino y cuántos tienen cuenta con código o comprobante para recuperar el dato. */
export async function resumenSinBancoDestino(db: SqlDriver): Promise<ResumenPendientesBancoDestino> {
  const pendientes = await listDepositosSinBancoDestino(db);
  const recuperables = pendientes.filter((d) => bancoPorCodigo(d.cuentaDestino) !== null || Boolean(d.imagenPath)).length;
  return { total: pendientes.length, recuperables };
}

/**
 * Completa `banco_destino` en los depósitos existentes que lo tengan vacío:
 * primero intenta por el código SUDEBAN de 4 dígitos en `cuenta_destino` (instantáneo) y, si no aplica,
 * vuelve a leer el comprobante guardado con el OCR. Guarda cada depósito a medida que avanza.
 */
export async function completarBancoDestino(db: SqlDriver, deps: DepsCompletarBancoDestino): Promise<ProgresoBancoDestino> {
  const pendientes = await listDepositosSinBancoDestino(db);
  const candidatos = pendientes.filter((d) => bancoPorCodigo(d.cuentaDestino) !== null || Boolean(d.imagenPath));
  const conocidos = await bancosConocidos(db);

  const estado: ProgresoBancoDestino = {
    procesados: 0,
    total: candidatos.length,
    actualizados: 0,
    sinDato: 0,
    errores: 0,
    cancelado: false,
  };
  deps.onProgreso?.({ ...estado });

  for (const d of candidatos) {
    if (deps.signal?.aborted) {
      estado.cancelado = true;
      deps.onProgreso?.({ ...estado });
      break;
    }

    let encontrado = bancoPorCodigo(d.cuentaDestino);
    let fallo = false;
    if (!encontrado && d.imagenPath) {
      try {
        const blob = await deps.leerImagen(d.imagenPath);
        encontrado = await deps.extraerBancoDestino(blob);
      } catch {
        fallo = true;
      }
    }

    if (fallo) {
      estado.errores++;
    } else if (encontrado && encontrado.trim()) {
      const canonico = bancoCanonico(encontrado, conocidos) ?? encontrado.trim();
      await db.execute("UPDATE depositos SET banco_destino = ?, actualizado_en = ? WHERE id = ? AND trim(banco_destino) = ''", [
        canonico,
        nowIso(),
        d.id,
      ]);
      estado.actualizados++;
    } else {
      estado.sinDato++;
    }

    estado.procesados++;
    deps.onProgreso?.({ ...estado });
  }

  return estado;
}
