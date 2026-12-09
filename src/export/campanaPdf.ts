import Decimal from "decimal.js";
import type { Content, ContentCanvas, ContextPageSize, CustomTableLayout, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { Campana } from "@/db/repos/campanas";
import type { CampanaView, DepositoCalculado, GerenteResumen, Resumen } from "@/domain/campanaView";
import { formatFecha, formatPeriodo, todayIso } from "@/domain/dates";
import { formatNumberVE, formatPct, formatTasa, formatUsd } from "@/domain/money";
import { COLOR, ESTADO_META_EXPORT, anchoBarra, colorBarra, colorTextoRestante, gerentesConPagina, hex, textoRestante, type OpcionesExportar } from "./estilo";
import { vistaMetas, type MetaVista } from "@/domain/metas";

/** Ancho útil de una hoja carta (612 pt) con márgenes de 40 pt. */
const ANCHO = 532;
const ANCHO_BARRA_TABLA = 90;

const negativo = (v: string) => new Decimal(v).isNegative() && !new Decimal(v).isZero();
const monto = (v: string, extra: Record<string, unknown> = {}): TableCell => ({
  text: formatNumberVE(v),
  alignment: "right",
  ...(negativo(v) ? { color: hex(COLOR.textoRojo) } : {}),
  ...extra,
});
const enc = (text: string, derecha = false): TableCell => ({ text, style: "encabezado", ...(derecha ? { alignment: "right" } : {}) });

/** Barra de avance; cada meta va como una raya vertical del color de su estado. */
function barra(ancho: number, alto: number, r: Resumen, color: string, metas: MetaVista[] = []): ContentCanvas {
  return {
    canvas: [
      { type: "rect", x: 0, y: 0, w: ancho, h: alto, r: alto / 2, color: hex(COLOR.grisBarra) },
      { type: "rect", x: 0, y: 0, w: ancho * anchoBarra(r), h: alto, r: alto / 2, color: hex(color) },
      ...metas.map((m) => {
        const x = Math.min(Math.max((ancho * m.posicion) / 100, 1), ancho - 1);
        return { type: "line" as const, x1: x, y1: -3, x2: x, y2: alto + 3, lineWidth: 1.5, lineColor: hex(ESTADO_META_EXPORT[m.estado].color) };
      }),
    ],
  };
}

/** Líneas horizontales finas, encabezado subrayado en azul, filas alternadas con un fondo suave y línea marcada sobre el total. */
function layoutTabla(conTotal: boolean): CustomTableLayout {
  return {
    fillColor: (i, node) => (i > 0 && i % 2 === 0 && !(conTotal && i === node.table.body.length - 1) ? hex(COLOR.banda) : null),
    hLineWidth: (i, node) => {
      const filas = node.table.body.length;
      if (i === 0) return 0;
      if (i === 1) return 1.5;
      if (conTotal && i === filas - 1) return 1;
      return i === filas ? 0 : 0.5;
    },
    hLineColor: (i, node) => {
      if (i === 1) return hex(COLOR.azul);
      return conTotal && i === node.table.body.length - 1 ? "#333333" : hex(COLOR.linea);
    },
    vLineWidth: () => 0,
    paddingLeft: () => 4,
    paddingRight: () => 4,
    paddingTop: () => 3,
    paddingBottom: () => 3,
  };
}

/** "$ X pagado / de $ Y" + barra + "Faltan $ Z · NN,N %…". */
function avance(r: Resumen, deTexto: string, color: string, cola: string, metas: MetaVista[] = []): Content[] {
  const restante = textoRestante(r);
  return [
    {
      columns: [
        { text: `${formatUsd(r.pagado)} pagado`, bold: true, fontSize: 11 },
        { text: `de ${formatUsd(r.asignado)}${deTexto}`, alignment: "right", color: hex(COLOR.gris) },
      ],
      margin: [0, 10, 0, 3],
    },
    barra(ANCHO, 8, r, color, metas),
    {
      text: [
        { text: restante.etiqueta },
        " ",
        { text: restante.monto, bold: true, color: hex(colorTextoRestante(r)) },
        ` · ${cola}`,
      ],
      color: hex(COLOR.gris),
      margin: [0, 3, 0, 0],
    },
  ];
}

/** Bajo la barra: el inicio y el fin de la campaña (el 100 %) y la tabla de metas. Sin metas, nada. */
function seccionMetas(campana: Campana, metas: MetaVista[]): Content[] {
  if (metas.length === 0) return [];
  const fin = campana.fechaFin ? `fin ${formatFecha(campana.fechaFin)}` : "sin fecha final";
  return [
    {
      columns: [
        { text: `Inicio ${formatFecha(campana.fechaInicio)}` },
        { text: `100 % · ${fin}`, alignment: "right" },
      ],
      fontSize: 8,
      color: hex(COLOR.gris),
      margin: [0, 2, 0, 0],
    },
    { text: "Metas", bold: true, fontSize: 11, margin: [0, 12, 0, 6] },
    {
      table: {
        headerRows: 1,
        widths: ["auto", "auto", "auto", "auto", "auto", "*"],
        body: [
          [enc("Para el"), enc("%", true), enc("Monto", true), enc("Falta", true), enc("Estado"), enc("Nota")],
          ...metas.map((m): TableCell[] => [
            formatFecha(m.fecha),
            { text: m.porcentaje !== null ? formatPct(Number(m.porcentaje)) : "", alignment: "right" },
            { text: formatUsd(m.montoUsd), alignment: "right" },
            { text: formatUsd(m.falta), alignment: "right" },
            { text: ESTADO_META_EXPORT[m.estado].texto, bold: true, color: hex(ESTADO_META_EXPORT[m.estado].color) },
            { text: m.nota ?? "", color: hex(COLOR.gris) },
          ]),
        ],
      },
      layout: layoutTabla(false),
    },
  ];
}

const periodoYEstado =(campana: Campana) => `${formatPeriodo(campana.fechaInicio, campana.fechaFin)} · ${campana.estado === "activa" ? "Activa" : "Cerrada"}`;

function franja(etiqueta: string, titulo: string, subtitulo: string): Content {
  return {
    table: {
      widths: ["*"],
      body: [
        [
          {
            fillColor: hex(COLOR.azul),
            color: "#ffffff",
            margin: [10, 8, 10, 8],
            stack: [
              { text: etiqueta, fontSize: 7, color: "#c9d6e8", characterSpacing: 0.5 },
              { text: titulo, fontSize: 18, bold: true },
              { text: subtitulo, color: "#c9d6e8" },
            ],
          },
        ],
      ],
    },
    layout: "noBorders",
  };
}

function tablaResumen(view: CampanaView): Content {
  const celdaAvance = (r: Resumen, color: string): TableCell => ({
    columns: [
      { width: ANCHO_BARRA_TABLA, ...barra(ANCHO_BARRA_TABLA, 5, r, color), margin: [0, 3, 0, 0] },
      { width: "*", text: formatPct(r.pct), alignment: "right" },
    ],
    columnGap: 6,
  });
  const body: TableCell[][] = [[enc("Gerente"), enc("Asignado", true), enc("Pagado", true), enc("Restante", true), enc("Avance")]];
  if (view.gerentes.length === 0) {
    body.push([{ text: "Sin gerentes asignados", colSpan: 5, alignment: "center", color: hex(COLOR.gris), margin: [0, 6, 0, 6] }, "", "", "", ""]);
  } else {
    for (const g of view.gerentes) {
      body.push([g.gerenteNombre, monto(g.asignado), monto(g.pagado), monto(g.restante), celdaAvance(g, colorBarra(g))]);
    }
    const t = view.total;
    body.push([
      { text: "Total", bold: true },
      monto(t.asignado, { bold: true }),
      monto(t.pagado, { bold: true }),
      monto(t.restante, { bold: true }),
      { text: formatPct(t.pct), bold: true, alignment: "right" },
    ]);
  }
  return {
    table: { headerRows: 1, widths: ["*", 70, 70, 70, 130], body },
    layout: layoutTabla(view.gerentes.length > 0),
  };
}

function tablaDepositos(g: GerenteResumen, deps: DepositoCalculado[]): Content {
  const body: TableCell[][] = [
    [enc("Fecha"), enc("Banco destino"), enc("Referencia"), enc("Cuenta destino"), enc("Monto Bs", true), enc("Tasa", true), enc("USD", true), enc("Saldo", true)],
  ];
  if (deps.length === 0) {
    body.push([
      { text: "Sin depósitos registrados", colSpan: 8, alignment: "center", color: hex(COLOR.gris), margin: [0, 6, 0, 6] },
      "", "", "", "", "", "", "",
    ]);
  } else {
    for (const d of deps) {
      body.push([
        formatFecha(d.fecha),
        d.bancoDestino,
        { text: d.referencia, wordBreak: "break-all" },
        { text: d.cuentaDestino, fontSize: 7, wordBreak: "break-all" },
        monto(d.montoBs),
        { text: formatTasa(d.tasaValor), alignment: "right" },
        monto(d.usd),
        monto(d.saldoGerenteRestante),
      ]);
    }
    const totalBs = deps.reduce((acc, d) => acc.plus(d.montoBs), new Decimal(0)).toFixed(2);
    body.push([
      { text: `Total (${deps.length} ${deps.length === 1 ? "depósito" : "depósitos"})`, colSpan: 4, bold: true },
      "", "", "",
      monto(totalBs, { bold: true }),
      "",
      monto(g.pagado, { bold: true }),
      monto(g.restante, { bold: true }),
    ]);
  }
  return {
    table: { headerRows: 1, widths: [46, 52, 70, "*", 62, 38, 50, 52], body },
    layout: layoutTabla(deps.length > 0),
    fontSize: 8,
    margin: [0, 14, 0, 0],
  };
}

const textoDepositos = (n: number) => `${n} ${n === 1 ? "depósito" : "depósitos"}`;

function paginaGerente(g: GerenteResumen, deps: DepositoCalculado[]): Content {
  return {
    pageBreak: "before",
    stack: [
      { text: g.gerenteNombre, fontSize: 16, bold: true },
      ...avance(g, " asignado", colorBarra(g), `${formatPct(g.pct)} · ${textoDepositos(g.cantidad)}`),
      tablaDepositos(g, deps),
    ],
  };
}

/** Carta vertical; desde la página 2, `encabezado` y el corte arriba; en la primera, solo el número de página al pie. */
function documento(titulo: string, encabezado: string, corte: string, content: Content[]): TDocumentDefinitions {
  return {
    info: { title: titulo, creator: "Control de Pagos" },
    pageSize: "LETTER",
    pageOrientation: "portrait",
    pageMargins: [40, 50, 40, 40],
    defaultStyle: { font: "Roboto", fontSize: 9, color: "#1a1a1a" },
    styles: { encabezado: { bold: true, color: hex(COLOR.azul) } },
    header: (pagina: number, total: number, _size: ContextPageSize): Content | null =>
      pagina === 1
        ? null
        : {
            margin: [40, 22, 40, 0],
            stack: [
              {
                columns: [
                  { text: encabezado },
                  { text: `Corte ${corte} · Pág. ${pagina} de ${total}`, alignment: "right" },
                ],
                fontSize: 8,
                color: hex(COLOR.azul),
              },
              { canvas: [{ type: "line", x1: 0, y1: 3, x2: ANCHO, y2: 3, lineWidth: 0.5, lineColor: hex(COLOR.azul) }] },
            ],
          },
    footer: (pagina: number, total: number): Content | null =>
      pagina === 1 ? { text: `Pág. 1 de ${total}`, alignment: "center", fontSize: 8, color: hex(COLOR.gris), margin: [0, 12, 0, 0] } : null,
    content,
  };
}

/** Reporte de la campaña para compartir: resumen por gerente y una página de depósitos por gerente. */
export function buildCampanaPdf(campana: Campana, view: CampanaView, generadoEn: Date = new Date(), opciones: OpcionesExportar = {}): TDocumentDefinitions {
  const corte = formatFecha(todayIso(generadoEn));
  const metas = vistaMetas(opciones.metas ?? [], view.total, todayIso(generadoEn)).metas;
  return documento(`Campaña ${campana.nombre}`, campana.nombre, corte, [
    franja(`REPORTE DE CAMPAÑA · CORTE ${corte}`, campana.nombre, periodoYEstado(campana)),
    ...avance(view.total, "", COLOR.barraAzul, `${formatPct(view.total.pct)} de avance`, metas),
    ...seccionMetas(campana, metas),
    { text: "Resumen por gerente", bold: true, fontSize: 11, margin: [0, 16, 0, 6] },
    tablaResumen(view),
    ...gerentesConPagina(view.gerentes, opciones).map((g) =>
      paginaGerente(
        g,
        view.depositos.filter((d) => d.asignacionId === g.asignacionId),
      ),
    ),
  ]);
}

/** Estado de cuenta de un gerente en la campaña: su avance y sus depósitos. */
export function buildGerentePdf(campana: Campana, view: CampanaView, asignacionId: number, generadoEn: Date = new Date()): TDocumentDefinitions {
  const g = view.gerentes.find((x) => x.asignacionId === asignacionId);
  if (!g) throw new Error(`Asignación ${asignacionId} fuera de la campaña ${campana.id}`);
  const corte = formatFecha(todayIso(generadoEn));
  const titulo = `${g.gerenteNombre} · ${campana.nombre}`;
  return documento(titulo, titulo, corte, [
    franja(`ESTADO DE CUENTA · CORTE ${corte}`, g.gerenteNombre, `Campaña ${campana.nombre} · ${periodoYEstado(campana)}`),
    ...avance(g, " asignado", colorBarra(g), `${formatPct(g.pct)} · ${textoDepositos(g.cantidad)}`),
    tablaDepositos(
      g,
      view.depositos.filter((d) => d.asignacionId === asignacionId),
    ),
  ]);
}
