import { Pencil, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BotonConMotivo, MOTIVO_CERRADA } from "@/components/BotonConMotivo";
import type { FacturaDetalle } from "@/domain/colecciones";
import { formatUsd } from "@/domain/money";

type Props = {
  factura: FacturaDetalle;
  hayColecciones: boolean;
  cerrada: boolean;
  onEditar: () => void;
};

/** Detalle de la factura por colecciones de un gerente dentro de su campaña. */
export function FacturaCard({ factura, hayColecciones, cerrada, onEditar }: Props) {
  if (!hayColecciones && factura.lineas.length === 0) return null;

  if (factura.lineas.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm">
        <div className="flex items-center gap-2 text-muted-foreground">
          <ReceiptText className="size-4 shrink-0" />
          <span>Saldo definido manualmente (sin factura por colecciones).</span>
        </div>
        <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
          <Button size="sm" variant="outline" disabled={cerrada} onClick={onEditar}>
            <ReceiptText />
            Asignar factura
          </Button>
        </BotonConMotivo>
      </div>
    );
  }

  return (
    <Card className="overflow-clip">
      <CardHeader className="flex flex-row items-center justify-between gap-3 py-3">
        <div className="flex items-center gap-2">
          <ReceiptText className="size-4 text-muted-foreground" />
          <CardTitle className="text-base">Factura por colecciones</CardTitle>
          <span className="text-xs text-muted-foreground tabular-nums">
            ({factura.unidades} {factura.unidades === 1 ? "unidad" : "unidades"})
          </span>
        </div>
        <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
          <Button size="sm" variant="outline" disabled={cerrada} onClick={onEditar}>
            <Pencil />
            Editar factura
          </Button>
        </BotonConMotivo>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Unidad de negocio</TableHead>
              <TableHead className="text-right">Precio</TableHead>
              <TableHead className="text-right">Cantidad</TableHead>
              <TableHead className="text-right">Subtotal</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {factura.lineas.map((l) => (
              <TableRow key={l.coleccionId}>
                <TableCell className="font-medium">{l.nombre}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUsd(l.precioUsd)}</TableCell>
                <TableCell className="text-right tabular-nums">{l.cantidad}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUsd(l.subtotalUsd)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>Total factura</TableCell>
              <TableCell className="text-right tabular-nums">{factura.unidades}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatUsd(factura.totalUsd)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  );
}
