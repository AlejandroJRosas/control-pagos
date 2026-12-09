import { useRef, useState } from "react";
import { ScanSearch, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { completarBancoDestino, resumenSinBancoDestino, type ProgresoBancoDestino } from "@/db/operaciones/completarBancoDestino";
import { extractor } from "@/extraction/extractor";
import { loadImageBlob } from "@/platform/images";
import { invalidate, useData } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";

/** Completa `banco_destino` en depósitos ya guardados leyendo su número de cuenta o su comprobante con el OCR. */
export function CompletarBancoDestinoCard() {
  const { data: resumen } = useData((db) => resumenSinBancoDestino(db), []);
  const [progreso, setProgreso] = useState<ProgresoBancoDestino | null>(null);
  const [corriendo, setCorriendo] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function ejecutar() {
    if (corriendo) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setCorriendo(true);
    try {
      const db = await getDb();
      const r = await completarBancoDestino(db, {
        leerImagen: loadImageBlob,
        extraerBancoDestino: async (blob) => (await extractor.extraerDeposito(blob)).fields.bancoDestino?.value ?? null,
        onProgreso: setProgreso,
        signal: ac.signal,
      });
      invalidate();
      if (r.cancelado) {
        toast.info(`Detenido: se completó el banco destino en ${r.actualizados} depósito(s).`);
      } else if (r.actualizados > 0) {
        const extra = r.sinDato + r.errores > 0 ? ` (${r.sinDato + r.errores} no lo traían o no se pudieron leer)` : "";
        toast.success(`Banco destino completado en ${r.actualizados} depósito(s)${extra}`);
      } else {
        toast.info("No se pudo extraer el banco destino de los depósitos pendientes.");
      }
    } catch (e) {
      reportError(e, "Completar banco destino");
    } finally {
      abortRef.current = null;
      setCorriendo(false);
    }
  }

  const pct = progreso && progreso.total > 0 ? Math.round((progreso.procesados / progreso.total) * 100) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Completar banco destino</CardTitle>
        <CardDescription>
          Rellena el banco destino en los depósitos registrados anteriormente a partir del código de la cuenta destino o volviendo a leer su comprobante.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!resumen ? (
          <p className="text-muted-foreground">Revisando depósitos…</p>
        ) : resumen.total === 0 ? (
          <p className="text-muted-foreground">Todos los depósitos registrados ya tienen banco destino.</p>
        ) : (
          <>
            <p>
              Hay <span className="font-medium tabular-nums">{resumen.total}</span>{" "}
              {resumen.total === 1 ? "depósito" : "depósitos"} sin banco destino
              {resumen.recuperables > 0
                ? ` (${resumen.recuperables} con comprobante o número de cuenta para leer).`
                : " (ninguno tiene comprobante ni número de cuenta con código de banco)."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void ejecutar()} disabled={corriendo || resumen.recuperables === 0}>
                <ScanSearch />
                {corriendo ? "Leyendo comprobantes…" : "Completar banco destino"}
              </Button>
              {corriendo && (
                <Button variant="outline" onClick={() => abortRef.current?.abort()}>
                  <Square />
                  Detener
                </Button>
              )}
            </div>
          </>
        )}
        {progreso && progreso.total > 0 && (
          <div className="space-y-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {progreso.procesados} de {progreso.total} revisados · {progreso.actualizados} completados
              {progreso.sinDato > 0 ? ` · ${progreso.sinDato} sin dato en la captura` : ""}
              {progreso.errores > 0 ? ` · ${progreso.errores} con error al leer` : ""}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
