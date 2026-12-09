import { useMemo, useState } from "react";
import { PackagePlus, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { STICKY_PIE, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Vacio } from "@/components/Feedback";
import { SortableHead, useOrden } from "@/components/SortableHead";
import { BotonConMotivo, MOTIVO_CERRADA } from "@/components/BotonConMotivo";
import { BotonEliminarFila } from "@/components/BotonEliminarFila";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { getDb } from "@/db";
import { deleteColeccion } from "@/db/repos/colecciones";
import {
  resumenColecciones,
  totalesColecciones,
  type Coleccion,
  type ColeccionResumen,
  type FacturaItem,
} from "@/domain/colecciones";
import { formatUsd } from "@/domain/money";
import { claveComparacion } from "@/domain/texto";
import { ordenar, type Columnas } from "@/lib/orden";
import { invalidate } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";

type Key = "nombre" | "precioUsd" | "gerentes" | "unidades" | "totalUsd";

const COLUMNAS: Columnas<ColeccionResumen, Key> = {
  nombre: { tipo: "texto", valor: (c) => c.nombre },
  precioUsd: { tipo: "decimal", valor: (c) => c.precioUsd },
  gerentes: { tipo: "numero", valor: (c) => c.gerentes },
  unidades: { tipo: "numero", valor: (c) => c.unidades },
  totalUsd: { tipo: "decimal", valor: (c) => c.totalUsd },
};

type Props = {
  colecciones: Coleccion[];
  items: FacturaItem[];
  cerrada: boolean;
  onNueva: () => void;
  onEditar: (c: ColeccionResumen) => void;
};

export function ColeccionesTab({ colecciones, items, cerrada, onNueva, onEditar }: Props) {
  const [buscar, setBuscar] = useState("");
  const [eliminar, setEliminar] = useState<ColeccionResumen | null>(null);
  const { orden, alternar } = useOrden<Key>({ key: "nombre", dir: 1 });

  const resumenes = useMemo(() => resumenColecciones(colecciones, items), [colecciones, items]);
  const visibles = useMemo(() => {
    const k = claveComparacion(buscar);
    const filtradas = k ? resumenes.filter((c) => claveComparacion(c.nombre).includes(k)) : resumenes;
    return ordenar(filtradas, COLUMNAS, orden ?? { key: "nombre", dir: 1 });
  }, [resumenes, buscar, orden]);
  const totales = useMemo(() => totalesColecciones(visibles), [visibles]);

  async function confirmarEliminar() {
    if (!eliminar) return;
    try {
      await deleteColeccion(await getDb(), eliminar.id);
      toast.success(`Colección "${eliminar.nombre}" eliminada`);
      invalidate();
    } catch (e) {
      reportError(e);
    } finally {
      setEliminar(null);
    }
  }

  if (colecciones.length === 0) {
    return (
      <Vacio texto="Todavía no hay colecciones registradas en esta campaña. Registra las unidades de negocio y sus precios para generar las facturas de los gerentes.">
        {!cerrada && (
          <Button onClick={onNueva}>
            <PackagePlus />
            Nueva colección
          </Button>
        )}
      </Vacio>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-buscar-tabla
            type="search"
            aria-label="Buscar colección"
            className="pl-8"
            placeholder="Buscar colección…"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
        </div>
        <div className="ml-auto">
          <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
            <Button disabled={cerrada} onClick={onNueva}>
              <Plus />
              Nueva colección
            </Button>
          </BotonConMotivo>
        </div>
      </div>

      {visibles.length === 0 ? (
        <Vacio texto="Ninguna colección coincide con la búsqueda.">
          <Button variant="outline" onClick={() => setBuscar("")}>
            Limpiar búsqueda
          </Button>
        </Vacio>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead col="nombre" orden={orden} onOrden={alternar}>
                Unidad de negocio
              </SortableHead>
              <SortableHead col="precioUsd" orden={orden} onOrden={alternar} className="text-right">
                Precio
              </SortableHead>
              <SortableHead col="gerentes" orden={orden} onOrden={alternar} className="text-right">
                Gerentes
              </SortableHead>
              <SortableHead col="unidades" orden={orden} onOrden={alternar} className="text-right">
                Unidades
              </SortableHead>
              <SortableHead col="totalUsd" orden={orden} onOrden={alternar} className="text-right">
                Total facturado
              </SortableHead>
              <TableHead className="text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibles.map((c) => {
              const motivoEliminar = cerrada
                ? MOTIVO_CERRADA
                : c.gerentes > 0
                  ? `Está en la factura de ${c.gerentes === 1 ? "1 gerente" : `${c.gerentes} gerentes`}`
                  : undefined;
              return (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.nombre}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUsd(c.precioUsd)}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.gerentes}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.unidades}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUsd(c.totalUsd)}</TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
                        <Button size="sm" variant="outline" disabled={cerrada} onClick={() => onEditar(c)}>
                          Editar
                        </Button>
                      </BotonConMotivo>
                      <BotonConMotivo motivo={motivoEliminar}>
                        <BotonEliminarFila
                          label={`Eliminar ${c.nombre}`}
                          disabled={!!motivoEliminar}
                          onClick={() => setEliminar(c)}
                        />
                      </BotonConMotivo>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter data-barra-inferior className={STICKY_PIE}>
            <TableRow>
              <TableCell colSpan={3} className="whitespace-nowrap">
                {`Total (${visibles.length} ${visibles.length === 1 ? "colección" : "colecciones"})`}
              </TableCell>
              <TableCell className="text-right tabular-nums">{totales.unidades}</TableCell>
              <TableCell className="text-right tabular-nums">{formatUsd(totales.totalUsd)}</TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      )}

      <ConfirmDialog
        open={eliminar !== null}
        onOpenChange={(o) => !o && setEliminar(null)}
        title="Eliminar colección"
        description={eliminar ? `Se eliminará "${eliminar.nombre}" de esta campaña.` : ""}
        confirmLabel="Eliminar"
        destructive
        onConfirm={confirmarEliminar}
      />
    </div>
  );
}
