import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "../testing/sqljsDriver";
import { depositoBase, seedBasico } from "../testing/fixtures";
import { createDeposito, getDeposito } from "../repos/depositos";
import { completarBancoDestino, resumenSinBancoDestino } from "./completarBancoDestino";

describe("completarBancoDestino", () => {
  it("deduce el banco destino por código SUDEBAN de la cuenta y por OCR del comprobante", async () => {
    const db = await createTestDb();
    const s = await seedBasico(db);

    // 1. Tiene código 0102 en cuentaDestino: se resuelve sin leer imagen.
    const idCuenta = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Mercantil", bancoDestino: "", referencia: "101", cuentaDestino: "0102-0145-42-0002478546", imagenPath: null }),
    );
    // 2. Sin código en cuentaDestino pero con comprobante: se lee por OCR.
    const idOcr = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Venezuela", bancoDestino: "", referencia: "102", cuentaDestino: "04141234567", imagenPath: "imagenes/a.png" }),
    );
    // 3. Ya tiene bancoDestino: no se toca.
    const idYaTiene = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Banesco", bancoDestino: "Banesco", referencia: "103", cuentaDestino: "0102", imagenPath: null }),
    );
    // 4. Sin código y sin imagen: queda pendiente sin procesarse.
    await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "BNC", bancoDestino: "", referencia: "104", cuentaDestino: "Inv. X", imagenPath: null }),
    );

    expect(await resumenSinBancoDestino(db)).toEqual({ total: 3, recuperables: 2 });

    const leerImagen = vi.fn(async () => new Blob(["img"], { type: "image/png" }));
    const extraerBancoDestino = vi.fn(async () => "Bancamiga");

    const r = await completarBancoDestino(db, { leerImagen, extraerBancoDestino });
    expect(r).toEqual({ procesados: 2, total: 2, actualizados: 2, sinDato: 0, errores: 0, cancelado: false });
    expect(leerImagen).toHaveBeenCalledTimes(1);
    expect(leerImagen).toHaveBeenCalledWith("imagenes/a.png");

    expect((await getDeposito(db, idCuenta))?.bancoDestino).toBe("Venezuela");
    expect((await getDeposito(db, idOcr))?.bancoDestino).toBe("Bancamiga");
    expect((await getDeposito(db, idYaTiene))?.bancoDestino).toBe("Banesco");
    expect(await resumenSinBancoDestino(db)).toEqual({ total: 1, recuperables: 0 });
  });

  it("tolera errores de imagen y permite cancelar sin perder lo ya guardado", async () => {
    const db = await createTestDb();
    const s = await seedBasico(db);

    const id1 = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Venezuela", bancoDestino: "", referencia: "201", cuentaDestino: "04141111111", imagenPath: "imagenes/1.png" }),
    );
    const id2 = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Venezuela", bancoDestino: "", referencia: "202", cuentaDestino: "04142222222", imagenPath: "imagenes/2.png" }),
    );
    const id3 = await createDeposito(
      db,
      s.asignacionId,
      depositoBase(s.tasaId, { banco: "Venezuela", bancoDestino: "", referencia: "203", cuentaDestino: "04143333333", imagenPath: "imagenes/3.png" }),
    );

    const ac = new AbortController();
    const r = await completarBancoDestino(db, {
      signal: ac.signal,
      leerImagen: async (p) => {
        if (p === "imagenes/1.png") throw new Error("no existe");
        return new Blob(["ok"], { type: "image/png" });
      },
      extraerBancoDestino: async () => {
        ac.abort();
        return "Mercantil";
      },
    });

    expect(r).toEqual({ procesados: 2, total: 3, actualizados: 1, sinDato: 0, errores: 1, cancelado: true });
    expect((await getDeposito(db, id1))?.bancoDestino).toBe("");
    expect((await getDeposito(db, id2))?.bancoDestino).toBe("Mercantil");
    expect((await getDeposito(db, id3))?.bancoDestino).toBe("");
  });
});
