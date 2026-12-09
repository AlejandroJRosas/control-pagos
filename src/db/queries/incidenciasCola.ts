import type { SqlDriver } from "../driver";
import type { ItemColaDeposito } from "../repos/cola";
import { bancosConocidos } from "../repos/bancosAlias";
import { feriadosSet } from "../repos/feriados";
import { bancoCanonico, claveDuplicado, clavePosibleRepetido, claveReferenciaUnica } from "@/domain/bancos";
import { duplicadosEnCola } from "@/domain/cola";
import { fechaDeTasa } from "@/domain/dates";
import { parseMonto } from "@/domain/money";
import type { ContextoIncidencia } from "@/features/lote/incidencias";

/**
 * Lo que cada pendiente de la cola tiene en común con lo registrado y con el resto de la cola, con una sola lectura de
 * depósitos, tasas y feriados. Los hechos no aparecen.
 */
export async function contextoIncidencias(db: SqlDriver, items: ItemColaDeposito[]): Promise<Map<number, ContextoIncidencia>> {
  const pendientes = items.filter((i) => i.estado === "pendiente");
  const resultado = new Map<number, ContextoIncidencia>();
  if (pendientes.length === 0) return resultado;

  const registrados = await db.select<{ fecha: string; banco: string; bancoDestino: string; referencia: string; montoBs: string }>(
    "SELECT fecha, banco, banco_destino AS bancoDestino, referencia, monto_bs AS montoBs FROM depositos",
  );
  const fechasConTasa = new Set((await db.select<{ fecha: string }>("SELECT fecha FROM tasas")).map((t) => t.fecha));
  const feriados = await feriadosSet(db);
  const conocidos = await bancosConocidos(db);

  const bancoReg = (r: { banco: string; bancoDestino: string }) => r.banco.trim() || r.bancoDestino.trim();
  const clavesDuplicado = new Set(registrados.map((r) => claveDuplicado(bancoReg(r), r.referencia)).filter(Boolean));
  const clavesRepetido = new Set(registrados.map((r) => clavePosibleRepetido(bancoReg(r), r.referencia, r.fecha, r.montoBs)).filter(Boolean));
  // Referencias ya registradas (excluyendo Provincial) con sus claves de duplicado, para detectar la misma referencia en otro banco.
  const refsRegistradas = new Map<string, Set<string>>();
  for (const r of registrados) {
    const b = bancoReg(r);
    const ref = claveReferenciaUnica(b, r.referencia);
    if (!ref) continue;
    const set = refsRegistradas.get(ref) ?? new Set<string>();
    set.add(claveDuplicado(b, r.referencia));
    refsRegistradas.set(ref, set);
  }

  const filas = pendientes.map((i) => {
    const { banco, bancoDestino, referencia, fecha, montoBs } = i.borrador.draft;
    const crudo = banco.trim() || (bancoDestino ?? "").trim();
    const canonico = bancoCanonico(crudo, conocidos) ?? crudo;
    return { id: i.id, estado: i.estado, banco: canonico, referencia: referencia.trim(), fecha, montoBs: parseMonto(montoBs) ?? "" };
  });
  const repetidoDe = (f: (typeof filas)[number]) => clavePosibleRepetido(f.banco, f.referencia, f.fecha, f.montoBs);
  const enCola = new Map<string, number>();
  const refsEnCola = new Map<string, Set<string>>();
  for (const f of filas) {
    enCola.set(repetidoDe(f), (enCola.get(repetidoDe(f)) ?? 0) + 1);
    const ref = claveReferenciaUnica(f.banco, f.referencia);
    if (ref) {
      const set = refsEnCola.get(ref) ?? new Set<string>();
      set.add(claveDuplicado(f.banco, f.referencia));
      refsEnCola.set(ref, set);
    }
  }

  for (const f of filas) {
    const dup = claveDuplicado(f.banco, f.referencia);
    const rep = repetidoDe(f);
    const ref = claveReferenciaUnica(f.banco, f.referencia);
    const colisionReg = ref !== "" && [...(refsRegistradas.get(ref) ?? [])].some((k) => !dup || k !== dup);
    const colisionCola = ref !== "" && [...(refsEnCola.get(ref) ?? [])].some((k) => k !== dup);
    resultado.set(f.id, {
      duplicado: (dup !== "" && clavesDuplicado.has(dup)) || duplicadosEnCola(filas, f.id).length > 0,
      posibleRepetido: (rep !== "" && (clavesRepetido.has(rep) || (enCola.get(rep) ?? 0) > 1)) || colisionReg || colisionCola,
      faltaTasa: f.fecha !== "" && !fechasConTasa.has(fechaDeTasa(f.fecha, feriados)),
    });
  }
  return resultado;
}
