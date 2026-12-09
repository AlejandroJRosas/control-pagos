import Decimal from "decimal.js";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MontoInput } from "@/components/MontoInput";
import { Field } from "@/components/Field";
import { Aviso } from "@/components/Feedback";
import { getDb } from "@/db";
import { createColeccion, updateColeccion } from "@/db/repos/colecciones";
import { validateColeccion, type ColeccionResumen } from "@/domain/colecciones";
import { parseMonto, toInputVE } from "@/domain/money";
import { invalidate } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";
import { useDialogoSinGuardar } from "@/hooks/useAvisoSinGuardar";

type Props = {
  campanaId: number;
  coleccion: ColeccionResumen | "nueva" | null;
  onOpenChange: (open: boolean) => void;
};

export function ColeccionFormDialog({ campanaId, coleccion, onOpenChange }: Props) {
  const editando = coleccion !== null && coleccion !== "nueva" ? coleccion : null;
  const [nombre, setNombre] = useState("");
  const [precioUsd, setPrecioUsd] = useState("");
  const [errors, setErrors] = useState<{ nombre?: string; precioUsd?: string }>({});
  const [saving, setSaving] = useState(false);

  const nombreOriginal = editando?.nombre ?? "";
  const precioOriginal = editando ? toInputVE(editando.precioUsd) : "";
  const sucio = coleccion !== null && (nombre !== nombreOriginal || precioUsd !== precioOriginal);
  const aviso = useDialogoSinGuardar(sucio, onOpenChange);

  useEffect(() => {
    if (!coleccion) return;
    if (coleccion === "nueva") {
      setNombre("");
      setPrecioUsd("");
    } else {
      setNombre(coleccion.nombre);
      setPrecioUsd(toInputVE(coleccion.precioUsd));
    }
    setErrors({});
  }, [coleccion]);

  const precioNuevo = parseMonto(precioUsd);
  const recalcula =
    editando !== null && editando.gerentes > 0 && precioNuevo !== null && !new Decimal(precioNuevo).eq(editando.precioUsd);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const r = validateColeccion({ nombre, precioUsd });
    if (!r.ok) return setErrors(r.errors);
    setSaving(true);
    try {
      const db = await getDb();
      if (editando) {
        const { actualizados } = await updateColeccion(db, editando.id, r.value);
        toast.success(
          actualizados > 0
            ? `Colección actualizada · saldo recalculado en ${actualizados === 1 ? "1 gerente" : `${actualizados} gerentes`}`
            : "Colección actualizada",
        );
      } else {
        await createColeccion(db, campanaId, r.value);
        toast.success("Colección agregada");
      }
      invalidate();
      onOpenChange(false);
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={coleccion !== null} onOpenChange={aviso.onOpenChange}>
      <DialogContent>
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{editando ? "Editar colección" : "Nueva colección"}</DialogTitle>
          </DialogHeader>
          <Field id="col-nombre" label="Nombre (Unidad de negocio)" error={errors.nombre} hint="Ej. Línea Hogar, Navidad, Infantil">
            <Input
              id="col-nombre"
              autoFocus
              value={nombre}
              onChange={(e) => {
                setNombre(e.target.value);
                setErrors((prev) => ({ ...prev, nombre: undefined }));
              }}
              placeholder="Ej. Línea Hogar"
            />
          </Field>
          <Field id="col-precio" label="Precio (USD)" error={errors.precioUsd} hint="Precio por unidad de esta colección">
            <MontoInput
              id="col-precio"
              className="text-right tabular-nums"
              value={precioUsd}
              onChange={(v) => {
                setPrecioUsd(v);
                setErrors((prev) => ({ ...prev, precioUsd: undefined }));
              }}
              placeholder="0,00"
            />
          </Field>
          {recalcula && editando && (
            <Aviso tono="warning">
              Al cambiar el precio se recalculará el saldo de{" "}
              {editando.gerentes === 1 ? "1 gerente que tiene" : `${editando.gerentes} gerentes que tienen`} esta colección en su factura.
            </Aviso>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => aviso.onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Guardando…" : editando ? "Guardar" : "Agregar"}
            </Button>
          </DialogFooter>
        </form>
        {aviso.dialogo}
      </DialogContent>
    </Dialog>
  );
}
