import { claveBanco, claveDuplicado, claveReferenciaUnica } from "./bancos";
import { compareCronologico } from "./campanaView";

type ConClave = { id: number; banco: string; bancoDestino?: string; referencia: string; fecha: string; creadoEn: string };

const bancoDe = (x: Pick<ConClave, "banco" | "bancoDestino">) => x.banco.trim() || x.bancoDestino?.trim() || "";

/** Depósitos con el mismo banco y referencia (`claveDuplicado`), en grupos de dos o más; cada grupo en orden cronológico. */
export function gruposDuplicados<T extends ConClave>(items: T[]): T[][] {
  const porClave = new Map<string, T[]>();
  for (const x of items) {
    const clave = claveDuplicado(bancoDe(x), x.referencia);
    if (!clave) continue;
    const g = porClave.get(clave);
    if (g) g.push(x);
    else porClave.set(clave, [x]);
  }
  return [...porClave.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort(compareCronologico))
    .sort((a, b) => compareCronologico(a[0], b[0]));
}

/**
 * Posibles colisiones: depósitos con la misma referencia (sin ceros iniciales, excluyendo Provincial) pero en bancos distintos.
 * No bloquea la exportación porque dos bancos distintos podrían coincidir por azar en una referencia corta, pero suele indicar
 * el mismo pago cargado dos veces con el banco errado.
 */
export function gruposColisionesReferencia<T extends ConClave>(items: T[]): T[][] {
  const porRef = new Map<string, T[]>();
  for (const x of items) {
    const ref = claveReferenciaUnica(bancoDe(x), x.referencia);
    if (!ref) continue;
    const g = porRef.get(ref);
    if (g) g.push(x);
    else porRef.set(ref, [x]);
  }
  return [...porRef.values()]
    .filter((g) => g.length > 1 && new Set(g.map((x) => claveBanco(bancoDe(x)))).size > 1)
    .map((g) => g.sort(compareCronologico))
    .sort((a, b) => compareCronologico(a[0], b[0]));
}
