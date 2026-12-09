import { describe, expect, it } from "vitest";
import {
  calcularFactura,
  parseCantidad,
  resumenColecciones,
  totalesColecciones,
  validateColeccion,
  validateFacturaItems,
  type Coleccion,
} from "./colecciones";

const COLS: Coleccion[] = [
  { id: 1, campanaId: 10, nombre: "Hogar", precioUsd: "12.50" },
  { id: 2, campanaId: 10, nombre: "Navidad", precioUsd: "30" },
  { id: 3, campanaId: 10, nombre: "Infantil", precioUsd: "7.335" },
];

describe("validateColeccion", () => {
  it("acepta nombre y precio positivos en formato venezolano", () => {
    expect(validateColeccion({ nombre: "  Línea Hogar ", precioUsd: "1.250,50" })).toEqual({
      ok: true,
      value: { nombre: "Línea Hogar", precioUsd: "1250.5" },
    });
  });

  it("rechaza nombre vacío y precio cero o inválido", () => {
    const r = validateColeccion({ nombre: "  ", precioUsd: "0" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.nombre).toBeTruthy();
      expect(r.errors.precioUsd).toBeTruthy();
    }
  });
});

describe("parseCantidad", () => {
  it("interpreta vacío como 0 y enteros no negativos", () => {
    expect(parseCantidad("")).toBe(0);
    expect(parseCantidad("  ")).toBe(0);
    expect(parseCantidad("0")).toBe(0);
    expect(parseCantidad("12")).toBe(12);
  });

  it("rechaza decimales, negativos y texto", () => {
    expect(parseCantidad("-1")).toBeNull();
    expect(parseCantidad("1.5")).toBeNull();
    expect(parseCantidad("2,5")).toBeNull();
    expect(parseCantidad("abc")).toBeNull();
  });
});

describe("calcularFactura", () => {
  it("calcula subtotales redondeados a 2 decimales y suma total y unidades", () => {
    const f = calcularFactura(COLS, [
      { coleccionId: 1, cantidad: 3 },
      { coleccionId: 3, cantidad: 1 },
    ]);
    expect(f).toEqual({
      lineas: [
        { coleccionId: 1, nombre: "Hogar", precioUsd: "12.50", cantidad: 3, subtotalUsd: "37.50" },
        { coleccionId: 3, nombre: "Infantil", precioUsd: "7.335", cantidad: 1, subtotalUsd: "7.34" },
      ],
      unidades: 4,
      totalUsd: "44.84",
    });
  });

  it("omite cantidades 0 y devuelve 0.00 si está vacía", () => {
    expect(calcularFactura(COLS, new Map([[1, 0]]))).toEqual({ lineas: [], unidades: 0, totalUsd: "0.00" });
  });
});

describe("validateFacturaItems", () => {
  it("exige al menos una cantidad mayor que 0", () => {
    const r = validateFacturaItems([
      { coleccionId: 1, cantidad: "" },
      { coleccionId: 2, cantidad: "0" },
    ]);
    expect(r.ok).toBe(false);
  });

  it("devuelve solo los ítems con cantidad positiva", () => {
    expect(
      validateFacturaItems([
        { coleccionId: 1, cantidad: "2" },
        { coleccionId: 2, cantidad: "" },
        { coleccionId: 3, cantidad: "5" },
      ]),
    ).toEqual({
      ok: true,
      value: [
        { coleccionId: 1, cantidad: 2 },
        { coleccionId: 3, cantidad: 5 },
      ],
    });
  });
});

describe("resumenColecciones y totalesColecciones", () => {
  it("agrupa gerentes, unidades y total por colección", () => {
    const r = resumenColecciones(COLS, [
      { asignacionId: 100, coleccionId: 1, cantidad: 2 },
      { asignacionId: 101, coleccionId: 1, cantidad: 4 },
      { asignacionId: 100, coleccionId: 2, cantidad: 1 },
    ]);
    expect(r).toEqual([
      { ...COLS[0], gerentes: 2, unidades: 6, totalUsd: "75.00" },
      { ...COLS[1], gerentes: 1, unidades: 1, totalUsd: "30.00" },
      { ...COLS[2], gerentes: 0, unidades: 0, totalUsd: "0.00" },
    ]);
    expect(totalesColecciones(r)).toEqual({ unidades: 7, totalUsd: "105.00" });
  });
});
