import { expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { createTestDb } from "@/db/testing/sqljsDriver";
import { seedBasico } from "@/db/testing/fixtures";
import { createColeccion, guardarFacturaAsignacion } from "@/db/repos/colecciones";
import { getAsignacion } from "@/db/repos/asignaciones";
import { renderApp } from "@/testing/renderApp";

it("registra colecciones en la campaña, genera la factura de un gerente y recalcula al cambiar el precio", async () => {
  const db = await createTestDb();
  const s = await seedBasico(db);
  const { user } = await renderApp(`/campanas/${s.campanaId}?tab=colecciones`, { db, hoy: "2026-10-19" });

  // Crear primera colección
  await user.click(await screen.findByRole("button", { name: "Nueva colección" }));
  let dialogo = await screen.findByRole("dialog");
  await user.type(within(dialogo).getByLabelText(/Nombre/), "Línea Hogar");
  await user.type(within(dialogo).getByLabelText(/Precio/), "25");
  await user.click(within(dialogo).getByRole("button", { name: "Agregar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect(await screen.findByText("Línea Hogar")).toBeInTheDocument();
  expect(screen.getByText("$ 25,00")).toBeInTheDocument();

  // Ir a Por gerente y asignar factura por colecciones
  await user.click(screen.getByRole("tab", { name: /Por gerente/ }));
  await user.click(await screen.findByRole("button", { name: "Editar" }));
  dialogo = await screen.findByRole("dialog");
  await user.click(await within(dialogo).findByRole("button", { name: "Por colecciones" }));
  await user.type(within(dialogo).getByLabelText("Cantidad de Línea Hogar"), "4");
  expect(within(dialogo).getAllByText("$ 100,00").length).toBeGreaterThan(0);
  await user.click(within(dialogo).getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toBe("100.00");

  // Volver a Colecciones: no deja eliminarla y al cambiar el precio recalcula el saldo del gerente
  await user.click(screen.getByRole("tab", { name: /Colecciones/ }));
  expect(await screen.findByRole("button", { name: "Eliminar Línea Hogar" })).toBeDisabled();

  await user.click(screen.getByRole("button", { name: "Editar" }));
  dialogo = await screen.findByRole("dialog");
  const precio = within(dialogo).getByLabelText(/Precio/);
  await user.clear(precio);
  await user.type(precio, "30");
  expect(within(dialogo).getByText(/recalculará el saldo de 1 gerente/i)).toBeInTheDocument();
  await user.click(within(dialogo).getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toBe("120.00");
});

it("muestra el detalle de la factura en la página del gerente y permite volver a saldo manual", async () => {
  const db = await createTestDb();
  const s = await seedBasico(db);
  const c1 = await createColeccion(db, s.campanaId, { nombre: "Hogar", precioUsd: "20" });
  const c2 = await createColeccion(db, s.campanaId, { nombre: "Navidad", precioUsd: "15.50" });
  await guardarFacturaAsignacion(db, s.asignacionId, [
    { coleccionId: c1, cantidad: 2 },
    { coleccionId: c2, cantidad: 2 },
  ]);

  const { user } = await renderApp(`/asignaciones/${s.asignacionId}`, { db, hoy: "2026-10-19" });

  expect(await screen.findByText("Factura por colecciones")).toBeInTheDocument();
  expect(screen.getByText("Hogar")).toBeInTheDocument();
  expect(screen.getByText("Navidad")).toBeInTheDocument();
  expect(screen.getAllByText("$ 71,00").length).toBeGreaterThan(0);

  // Cambiar a saldo manual desde Editar factura
  await user.click(screen.getByRole("button", { name: "Editar factura" }));
  const dialogo = await screen.findByRole("dialog");
  await user.click(within(dialogo).getByRole("button", { name: "Saldo manual" }));
  const saldo = within(dialogo).getByLabelText(/Saldo a pagar/);
  await user.clear(saldo);
  await user.type(saldo, "180");
  await user.click(within(dialogo).getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect((await getAsignacion(db, s.asignacionId))!.saldoUsd).toMatch(/^180(\.0+)?$/);
  expect(await screen.findByText(/Saldo definido manualmente/i)).toBeInTheDocument();
});
