import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MontoInput } from "@/components/MontoInput";
import { Field } from "@/components/Field";
import { BuscadorSelect } from "@/components/BuscadorSelect";
import { getDb } from "@/db";
import { setJefeAsignacion, updateSaldoAsignacion } from "@/db/repos/asignaciones";
import {
  guardarFacturaAsignacion,
  limpiarFacturaAsignacion,
  listColecciones,
  listFacturaItemsAsignacion,
} from "@/db/repos/colecciones";
import { descendientes, type Jefes } from "@/domain/arbol";
import { calcularFactura, parseCantidad, subtotalColeccion, validateFacturaItems } from "@/domain/colecciones";
import { validateSaldo } from "@/domain/validation";
import { formatUsd, toInputVE } from "@/domain/money";
import { invalidate, useData } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";
import { useDialogoSinGuardar } from "@/hooks/useAvisoSinGuardar";
import { cn } from "@/lib/utils";

export type ModoSaldo = "manual" | "colecciones";

export type AsignacionEditable = {
  id: number;
  campanaId: number;
  gerenteNombre: string;
  saldoUsd: string;
  jefeId: number | null;
  modoInicial?: ModoSaldo;
};

type Props = {
  asignacion: AsignacionEditable | null;
  /** Los gerentes de la campaña (asignación y nombre): de ahí sale el jefe. */
  companeros: { id: number; gerenteNombre: string }[];
  jefes: Jefes;
  onOpenChange: (open: boolean) => void;
};

function normalizarCantidades(cantidades: Record<number, string>): string {
  return Object.entries(cantidades)
    .map(([k, v]) => [Number(k), parseCantidad(v) ?? -1] as const)
    .filter(([, n]) => n !== 0)
    .sort((a, b) => a[0] - b[0])
    .map(([k, n]) => `${k}:${n}`)
    .join(",");
}

/** Edita el saldo a pagar (manual o generado por colecciones) y el jefe de un gerente en la campaña. */
export function AsignacionFormDialog({ asignacion, companeros, jefes, onOpenChange }: Props) {
  const { data: datosFactura } = useData(
    async (db) => {
      if (!asignacion) return null;
      const [colecciones, items] = await Promise.all([
        listColecciones(db, asignacion.campanaId),
        listFacturaItemsAsignacion(db, asignacion.id),
      ]);
      return { asignacionId: asignacion.id, colecciones, items };
    },
    [asignacion?.id, asignacion?.campanaId],
  );

  const [modo, setModo] = useState<ModoSaldo>("manual");
  const [modoOriginal, setModoOriginal] = useState<ModoSaldo>("manual");
  const [saldo, setSaldo] = useState("");
  const [cantidades, setCantidades] = useState<Record<number, string>>({});
  const [cantidadesOriginales, setCantidadesOriginales] = useState<Record<number, string>>({});
  const [jefe, setJefe] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [errorItems, setErrorItems] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  const jefeOriginal = asignacion?.jefeId == null ? "" : String(asignacion.jefeId);

  useEffect(() => {
    if (!asignacion) return;
    setSaldo(toInputVE(asignacion.saldoUsd));
    setJefe(asignacion.jefeId === null ? "" : String(asignacion.jefeId));
    setModo(asignacion.modoInicial ?? "manual");
    setModoOriginal("manual");
    setCantidades({});
    setCantidadesOriginales({});
    setError(undefined);
    setErrorItems(undefined);
  }, [asignacion]);

  useEffect(() => {
    if (!asignacion || !datosFactura || datosFactura.asignacionId !== asignacion.id) return;
    const orig: Record<number, string> = {};
    for (const it of datosFactura.items) orig[it.coleccionId] = String(it.cantidad);
    const tieneFactura = datosFactura.items.length > 0;
    const origModo: ModoSaldo = tieneFactura ? "colecciones" : "manual";
    setCantidadesOriginales(orig);
    setCantidades(orig);
    setModoOriginal(origModo);
    setModo(asignacion.modoInicial ?? origModo);
  }, [asignacion, datosFactura]);

  const colecciones = asignacion && datosFactura?.asignacionId === asignacion.id ? datosFactura.colecciones : [];

  const previewFactura = useMemo(() => {
    const mapa = new Map<number, number>();
    for (const c of colecciones) {
      const n = parseCantidad(cantidades[c.id] ?? "");
      if (n !== null && n > 0) mapa.set(c.id, n);
    }
    return calcularFactura(colecciones, mapa);
  }, [colecciones, cantidades]);

  const sucio = useMemo(() => {
    if (!asignacion) return false;
    if (jefe !== jefeOriginal) return true;
    if (modo !== modoOriginal) return true;
    if (modo === "manual") return saldo !== toInputVE(asignacion.saldoUsd);
    return normalizarCantidades(cantidades) !== normalizarCantidades(cantidadesOriginales);
  }, [asignacion, jefe, jefeOriginal, modo, modoOriginal, saldo, cantidades, cantidadesOriginales]);

  const aviso = useDialogoSinGuardar(sucio, onOpenChange);

  const opciones = useMemo(() => {
    if (!asignacion) return [];
    const excluidos = new Set([asignacion.id, ...descendientes(jefes, asignacion.id)]);
    return [
      { value: "", label: "Sin jefe" },
      ...companeros.filter((c) => !excluidos.has(c.id)).map((c) => ({ value: String(c.id), label: c.gerenteNombre })),
    ];
  }, [asignacion, companeros, jefes]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!asignacion) return;
    setError(undefined);
    setErrorItems(undefined);

    if (modo === "manual") {
      const r = validateSaldo(saldo);
      if (!r.ok) return setError(r.errors.saldoUsd);
      setSaving(true);
      try {
        const db = await getDb();
        if (modoOriginal === "colecciones") {
          await limpiarFacturaAsignacion(db, asignacion.id, r.value);
        } else if (saldo !== toInputVE(asignacion.saldoUsd)) {
          await updateSaldoAsignacion(db, asignacion.id, r.value);
        }
        if (jefe !== jefeOriginal) await setJefeAsignacion(db, asignacion.id, jefe === "" ? null : Number(jefe));
        toast.success("Gerente actualizado");
        invalidate();
        onOpenChange(false);
      } catch (err) {
        reportError(err);
      } finally {
        setSaving(false);
      }
      return;
    }

    const r = validateFacturaItems(colecciones.map((c) => ({ coleccionId: c.id, cantidad: cantidades[c.id] ?? "" })));
    if (!r.ok) return setErrorItems(r.errors.items);
    setSaving(true);
    try {
      const db = await getDb();
      await guardarFacturaAsignacion(db, asignacion.id, r.value);
      if (jefe !== jefeOriginal) await setJefeAsignacion(db, asignacion.id, jefe === "" ? null : Number(jefe));
      toast.success("Factura y saldo actualizados");
      invalidate();
      onOpenChange(false);
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={asignacion !== null} onOpenChange={aviso.onOpenChange}>
      <DialogContent className={cn(modo === "colecciones" && "sm:max-w-lg")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Editar a {asignacion?.gerenteNombre} en la campaña</DialogTitle>
          </DialogHeader>

          {(colecciones.length > 0 || modo === "colecciones") && (
            <div role="group" aria-label="Cómo definir el saldo" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              <button
                type="button"
                aria-pressed={modo === "manual"}
                onClick={() => {
                  setModo("manual");
                  setErrorItems(undefined);
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  modo === "manual" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Saldo manual
              </button>
              <button
                type="button"
                aria-pressed={modo === "colecciones"}
                onClick={() => {
                  setModo("colecciones");
                  setError(undefined);
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  modo === "colecciones" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Por colecciones
              </button>
            </div>
          )}

          {modo === "manual" ? (
            <div className="grid gap-2">
              <Field id="a-saldo" label="Saldo a pagar (USD)" error={error} hint="Ej. 1.500,00">
                <MontoInput
                  id="a-saldo"
                  autoFocus
                  className="text-right tabular-nums"
                  value={saldo}
                  onChange={(v) => {
                    setSaldo(v);
                    setError(undefined);
                  }}
                />
              </Field>
              {modoOriginal === "colecciones" && (
                <p className="text-xs text-muted-foreground">
                  Al guardar un saldo manual se quitará el detalle de colecciones de su factura.
                </p>
              )}
            </div>
          ) : colecciones.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Esta campaña todavía no tiene colecciones registradas. Agrégalas primero en la pestaña Colecciones.
            </p>
          ) : (
            <div className="grid gap-2">
              <div className="max-h-64 overflow-y-auto rounded-lg border">
                <div className="sticky top-0 z-10 grid grid-cols-[1fr_5.5rem_5.5rem] items-center gap-2 border-b bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
                  <span>Unidad de negocio</span>
                  <span className="text-right">Cantidad</span>
                  <span className="text-right">Subtotal</span>
                </div>
                {colecciones.map((c) => {
                  const raw = cantidades[c.id] ?? "";
                  const n = parseCantidad(raw);
                  const invalido = n === null;
                  const sub = n !== null && n > 0 ? formatUsd(subtotalColeccion(c.precioUsd, n)) : "—";
                  return (
                    <div key={c.id} className="grid grid-cols-[1fr_5.5rem_5.5rem] items-center gap-2 border-b px-3 py-2 last:border-b-0">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{c.nombre}</div>
                        <div className="text-xs text-muted-foreground tabular-nums">{formatUsd(c.precioUsd)} c/u</div>
                      </div>
                      <Input
                        type="text"
                        inputMode="numeric"
                        aria-label={`Cantidad de ${c.nombre}`}
                        aria-invalid={invalido}
                        placeholder="0"
                        className="h-8 text-right tabular-nums"
                        value={raw}
                        onChange={(e) => {
                          setCantidades((prev) => ({ ...prev, [c.id]: e.target.value }));
                          setErrorItems(undefined);
                        }}
                      />
                      <span className="text-right text-sm tabular-nums">{sub}</span>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <span className="text-muted-foreground">
                  Total factura ({previewFactura.unidades} {previewFactura.unidades === 1 ? "unidad" : "unidades"})
                </span>
                <span className="font-semibold tabular-nums">{formatUsd(previewFactura.totalUsd)}</span>
              </div>
              {errorItems && <p className="text-xs text-destructive">{errorItems}</p>}
            </div>
          )}

          <Field id="a-jefe" label="Jefe" hint="Quién responde por él en esta campaña">
            <BuscadorSelect id="a-jefe" value={jefe} onChange={setJefe} opciones={opciones} placeholder="Sin jefe" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => aviso.onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || (modo === "colecciones" && colecciones.length === 0)}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
        {aviso.dialogo}
      </DialogContent>
    </Dialog>
  );
}
