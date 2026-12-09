import { describe, expect, it } from "vitest";
import { createTestDb } from "../testing/sqljsDriver";
import { seedBasico } from "../testing/fixtures";
import { createGerente } from "./gerentes";
import { createAsignacion, deleteAsignacion, getAsignacion } from "./asignaciones";
import { setEstadoCampana } from "./campanas";
import { eliminarCampana } from "../operaciones/eliminarCampana";
import {
  createColeccion,
  deleteColeccion,
  guardarFacturaAsignacion,
  limpiarFacturaAsignacion,
  listColecciones,
  listFacturaItemsAsignacion,
  listFacturaItemsCampana,
  updateColeccion,
} from "./colecciones";

describe("colecciones y facturas", () => {
  it("crea, lista, actualiza y elimina colecciones de una campaña", async () => {
    const db = await createTestDb();
    const s = await seedBasico(db);

    const id1 = await createColeccion(db, s.campanaId, { nombre: "Hogar", precioUsd: "15.5" });
    const id2 = await createColeccion(db, s.campanaId, { nombre: "Básicos", precioUsd: "10" });

    const lista = await listColecciones(db, s.campanaId);
    expect(lista.map((c) => c.nombre)).toEqual(["Básicos", "Hogar"]);

    // No permite duplicados ignorando mayúsculas y acentos
    await expect(createColeccion(db, s.campanaId, { nombre: "basicos", precioUsd: "12" })).rejects.toThrow(/Ya existe/);

    await updateColeccion(db, id1, { nombre: "Línea Hogar", precioUsd: "16" });
    expect((await listColecciones(db, s.campanaId)).find((c) => c.id === id1)).toMatchObject({
      nombre: "Línea Hogar",
      precioUsd: "16",
    });

    await deleteColeccion(db, id2);
    expect((await listColecciones(db, s.campanaId)).map((c) => c.id)).toEqual([id1]);
  });

  it("asigna factura a un gerente, recalcula saldo al cambiar el precio y permite volver a saldo manual", async () => {
    const db = await createTestDb();
    const s = await seedBasico(db);
    const g2 = await createGerente(db, { nombre: "Luis", telefono: null });
    const a2 = await createAsignacion(db, { campanaId: s.campanaId, gerenteId: g2, saldoUsd: "500" });

    const c1 = await createColeccion(db, s.campanaId, { nombre: "Hogar", precioUsd: "20" });
    const c2 = await createColeccion(db, s.campanaId, { nombre: "Navidad", precioUsd: "35.50" });

    const total = await guardarFacturaAsignacion(db, s.asignacionId, [
      { coleccionId: c1, cantidad: 3 },
      { coleccionId: c2, cantidad: 2 },
    ]);
    expect(total).toBe("131.00");
    expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toBe("131.00");
    expect(await listFacturaItemsAsignacion(db, s.asignacionId)).toHaveLength(2);
    expect(await listFacturaItemsCampana(db, s.campanaId)).toHaveLength(2);

    // No deja eliminar colección en uso
    await expect(deleteColeccion(db, c1)).rejects.toThrow(/factura de 1 gerente/);

    // Al cambiar el precio de c1, recalcula solo a los gerentes que tienen c1 en su factura (no a a2 que es manual)
    const r = await updateColeccion(db, c1, { nombre: "Hogar", precioUsd: "25" });
    expect(r).toEqual({ actualizados: 1 });
    expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toBe("146.00");
    expect((await getAsignacion(db, a2))!.saldoUsd).toBe("500");

    // Volver a saldo manual limpia los ítems y libera la colección para poder eliminarla
    await limpiarFacturaAsignacion(db, s.asignacionId, "200");
    expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toBe("200");
    expect(await listFacturaItemsAsignacion(db, s.asignacionId)).toEqual([]);
    await deleteColeccion(db, c1);
    expect((await listColecciones(db, s.campanaId)).map((c) => c.id)).toEqual([c2]);
  });

  it("respeta campaña cerrada y limpia al quitar gerente o eliminar campaña", async () => {
    const db = await createTestDb();
    const s = await seedBasico(db);
    const c1 = await createColeccion(db, s.campanaId, { nombre: "Hogar", precioUsd: "10" });
    await guardarFacturaAsignacion(db, s.asignacionId, [{ coleccionId: c1, cantidad: 4 }]);

    await setEstadoCampana(db, s.campanaId, "cerrada");
    await expect(createColeccion(db, s.campanaId, { nombre: "Otra", precioUsd: "5" })).rejects.toThrow(/cerrada/i);
    await expect(updateColeccion(db, c1, { nombre: "Hogar", precioUsd: "12" })).rejects.toThrow(/cerrada/i);
    await expect(deleteColeccion(db, c1)).rejects.toThrow(/cerrada/i);
    await expect(guardarFacturaAsignacion(db, s.asignacionId, [{ coleccionId: c1, cantidad: 2 }])).rejects.toThrow(/cerrada/i);

    await setEstadoCampana(db, s.campanaId, "activa");
    // Quitar gerente borra sus factura_items por cascada
    await deleteAsignacion(db, s.asignacionId);
    expect(await listFacturaItemsCampana(db, s.campanaId)).toEqual([]);

    // Eliminar campaña borra colecciones y facturas sin error de FK
    const g2 = await createGerente(db, { nombre: "Pedro", telefono: null });
    const a2 = await createAsignacion(db, { campanaId: s.campanaId, gerenteId: g2, saldoUsd: "100" });
    await guardarFacturaAsignacion(db, a2, [{ coleccionId: c1, cantidad: 2 }]);
    await eliminarCampana(db, s.campanaId);
    expect(await listColecciones(db, s.campanaId)).toEqual([]);
  });
});
