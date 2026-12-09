import { Fragment, memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Decimal from "decimal.js";
import { useLocation, useNavigate } from "react-router";
import { ArrowDown, ArrowRightLeft, ArrowUp, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ImageIcon, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { STICKY_PIE, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agruparPorDia, compareCronologico, compareRecientePrimero, type FilaDeposito, type GrupoDia } from "@/domain/campanaView";
import { formatFecha, nombreDia } from "@/domain/dates";
import { formatNumberVE, formatTasa, formatUsd } from "@/domain/money";
import { getDb } from "@/db";
import { deleteDepositos } from "@/db/repos/depositos";
import { invalidate } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";
import { avisarDepositosEliminados } from "@/lib/deshacer";
import { conVolver } from "@/lib/volver";
import { conRecorrido } from "@/lib/recorrido";
import { ordenar, type Columnas } from "@/lib/orden";
import { agruparPie, columnasVisibles, useColumnas } from "@/lib/columnas";
import { useDiasPlegados } from "@/lib/diasPlegados";
import { Casilla } from "./Casilla";
import { BotonEliminarFila } from "./BotonEliminarFila";
import { ColumnasMenu } from "./ColumnasMenu";
import { ComprobanteIcono } from "./ComprobanteIcono";
import { ConfirmDialog } from "./ConfirmDialog";
import { Vacio } from "./Feedback";
import { MoverDepositosDialog, type AsignacionDestino } from "./MoverDepositosDialog";
import { EditarDepositosDialog } from "./EditarDepositosDialog";
import { SortableHead, useOrden } from "./SortableHead";
import { cn } from "@/lib/utils";

type Props = {
  filas: FilaDeposito[];
  mostrarGerente: boolean;
  saldoLabel: string;
  /** Dónde se está: la franja fija sobre las columnas (campaña › vista y el saldo restante), para no perderse al bajar. */
  contexto: { campana: string; vista: string; saldo: string };
  /** De quién es el total del pie ("campaña" o el gerente). */
  totalDe: string;
  totales?: { totalBs: string; totalUsd: string; cantidad: number };
  /** Campaña cerrada: sin selección ni eliminación. */
  soloLectura?: boolean;
  /** Qué mostrar si no hay filas (por defecto, "No hay depósitos."). */
  vacio?: ReactNode;
  /** Nombre de esta pantalla en el botón de volver del depósito. */
  volverLabel: string;
  /** Con qué se recuerdan los días plegados (p. ej. `asignacion-3`). */
  clave: string;
  /** Con búsqueda o filtros se ve todo, aunque haya días plegados. */
  filtrando?: boolean;
  /** Los gerentes de la campaña (con su jefe): a quién se pueden pasar los depósitos marcados. */
  asignaciones: AsignacionDestino[];
};

type Ordenable = "fecha" | "gerente" | "banco" | "bancoOrigen" | "referencia" | "cuenta" | "montoBs" | "tasa" | "usd" | "saldo" | "observaciones";
type Col = Ordenable | "comprobante";
const TODAS: Col[] = ["comprobante", "fecha", "gerente", "banco", "bancoOrigen", "referencia", "cuenta", "montoBs", "tasa", "usd", "saldo", "observaciones"];
const SIN_GERENTE = TODAS.filter((c) => c !== "gerente");
// Se recuperan con el menú de columnas; a quien ya guardó las suyas no le cambia las que ya tenía.
const OCULTAS_POR_DEFECTO: Col[] = ["bancoOrigen", "cuenta", "tasa"];
const CON_TOTAL: Col[] = ["montoBs", "usd"];
// Agrupada por día, la fecha y la tasa (una por día) van en la fila del día.
const EN_FILA_DIA: Col[] = ["fecha", "tasa"];
const NUMERICAS: Col[] = ["montoBs", "tasa", "usd", "saldo"];
const COLUMNAS: Columnas<FilaDeposito, Ordenable> = {
  fecha: { tipo: "texto", valor: (d) => d.fecha },
  gerente: { tipo: "texto", valor: (d) => d.gerenteNombre },
  banco: { tipo: "texto", valor: (d) => d.bancoDestino },
  bancoOrigen: { tipo: "texto", valor: (d) => d.banco },
  referencia: { tipo: "texto", valor: (d) => d.referencia },
  cuenta: { tipo: "texto", valor: (d) => d.cuentaDestino },
  montoBs: { tipo: "decimal", valor: (d) => d.montoBs },
  tasa: { tipo: "decimal", valor: (d) => d.tasaValor },
  usd: { tipo: "decimal", valor: (d) => d.usd },
  saldo: { tipo: "decimal", valor: (d) => d.saldoMostrado },
  observaciones: { tipo: "texto", valor: (d) => d.observaciones },
};

const num = "text-right tabular-nums";
// El encabezado mide h-8 (contexto) + h-10 (columnas): la fila del día se pega justo debajo. El borde va como sombra
// porque con border-collapse los bordes de una celda sticky no la acompañan.
const STICKY_DIA = "sticky top-18 z-10 bg-muted py-1.5 shadow-[inset_0_-1px_0_var(--border)]";

/** La captura de la tasa junto a su valor (en la columna Tasa o en la fila del día), como el comprobante del depósito. */
function CapturaTasa({ path }: { path: string }) {
  return <ComprobanteIcono path={path} label="Ver la captura de la tasa" className="size-6" />;
}

function Celda({ col, d }: { col: Col; d: FilaDeposito }) {
  switch (col) {
    case "fecha":
      return <TableCell>{formatFecha(d.fecha)}</TableCell>;
    case "gerente":
      return <TableCell>{d.gerenteNombre}</TableCell>;
    case "banco":
      return <TableCell>{d.bancoDestino}</TableCell>;
    case "bancoOrigen":
      return <TableCell>{d.banco}</TableCell>;
    case "referencia":
      return <TableCell className="font-mono">{d.referencia}</TableCell>;
    case "cuenta":
      return <TableCell className="font-mono text-xs">{d.cuentaDestino}</TableCell>;
    case "montoBs":
      return <TableCell className={num}>{formatNumberVE(d.montoBs)}</TableCell>;
    case "tasa":
      return (
        <TableCell className={cn(num, "py-0")}>
          <span className="inline-flex items-center gap-0.5">
            {d.tasaImagenPath && <CapturaTasa path={d.tasaImagenPath} />}
            {formatTasa(d.tasaValor)}
          </span>
        </TableCell>
      );
    case "usd":
      return <TableCell className={num}>{formatUsd(d.usd)}</TableCell>;
    case "saldo":
      return (
        <TableCell className={cn(num, new Decimal(d.saldoMostrado).isNegative() && "font-medium text-destructive")}>{formatUsd(d.saldoMostrado)}</TableCell>
      );
    case "observaciones":
      return (
        <TableCell className="max-w-48 truncate" title={d.observaciones ?? ""}>
          {d.observaciones}
        </TableCell>
      );
    case "comprobante":
      return (
        <TableCell className="w-9 py-0 pr-0">
          {d.imagenPath ? <ComprobanteIcono path={d.imagenPath} /> : <span className="pl-2.5 text-muted-foreground">—</span>}
        </TableCell>
      );
  }
}

/** Cuántos depósitos se dibujan de entrada y cuántos más cada vez que se llega al final (una campaña puede tener miles). */
export const TRAMO_FILAS = 150;

const hayObservador = () => typeof IntersectionObserver === "function";

type FilaProps = {
  d: FilaDeposito;
  visibles: Col[];
  marcado: boolean;
  soloLectura: boolean;
  onAbrir: (id: number) => void;
  onMarcar: (ids: number[], si: boolean) => void;
  onEliminar: (ids: number[]) => void;
};

/** Una fila de depósito. Memorizada: marcar una casilla o plegar un día no vuelve a dibujar las demás. */
const FilaDepositoRow = memo(function FilaDepositoRow({ d, visibles, marcado, soloLectura, onAbrir, onMarcar, onEliminar }: FilaProps) {
  return (
    <TableRow className="cursor-pointer" data-state={marcado ? "selected" : undefined} onClick={() => onAbrir(d.id)}>
      {!soloLectura && (
        <TableCell onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" aria-label={`Seleccionar depósito ${d.referencia}`} checked={marcado} onChange={(e) => onMarcar([d.id], e.target.checked)} />
        </TableCell>
      )}
      {visibles.map((col) => (
        <Celda key={col} col={col} d={d} />
      ))}
      {!soloLectura && (
        <TableCell className="py-0" onClick={(e) => e.stopPropagation()}>
          <BotonEliminarFila label="Eliminar depósito" onClick={() => onEliminar([d.id])} />
        </TableCell>
      )}
    </TableRow>
  );
});

/**
 * Avisa cuando `el` (la fila de "Mostrando N de M") queda cerca de verse dentro del `<main>` que hace scroll. Se vuelve a
 * observar con cada tramo (`limite`): así, si tras dibujar uno sigue a la vista, llega el siguiente.
 */
function useAlLlegarAlFinal(el: HTMLElement | null, limite: number, onLlegar: () => void) {
  useEffect(() => {
    if (!el || !hayObservador()) return;
    const obs = new IntersectionObserver((entradas) => entradas.some((e) => e.isIntersecting) && onLlegar(), {
      root: el.closest("main"),
      rootMargin: "0px 0px 800px 0px",
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [el, limite, onLlegar]);
}

/** Título y texto de la confirmación de eliminar: con uno solo, cuál (referencia, fecha y monto). */
function descripcionBorrar(depositos: FilaDeposito[]) {
  const d = depositos[0];
  if (depositos.length === 1)
    return {
      titulo: "Eliminar depósito",
      descripcion: `Se eliminará el depósito ${d.banco} · ref. ${d.referencia} del ${formatFecha(d.fecha)} por Bs ${formatNumberVE(d.montoBs)} (${formatUsd(d.usd)}) y los saldos se recalcularán. Podrás deshacerlo desde el aviso.`,
    };
  const n = depositos.length;
  return { titulo: `Eliminar ${n} depósitos`, descripcion: `Se eliminarán ${n} depósitos y los saldos se recalcularán. Podrás deshacerlo desde el aviso.` };
}

/** Si `el` (la barra de arriba de la tabla) quedó fuera de la vista del `<main>` al bajar. Sin IntersectionObserver, nunca. */
function useFueraDeVista(el: HTMLElement | null) {
  const [fuera, setFuera] = useState(false);
  useEffect(() => {
    if (!el || !hayObservador()) return;
    const obs = new IntersectionObserver((entradas) => setFuera(!entradas[entradas.length - 1].isIntersecting), { root: el.closest("main") });
    obs.observe(el);
    return () => obs.disconnect();
  }, [el]);
  return fuera;
}

export function DepositosTable({ filas, mostrarGerente, saldoLabel, contexto, totalDe, totales, soloLectura = false, vacio, volverLabel, clave, filtrando = false, asignaciones }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const { orden, setOrden, alternar } = useOrden<Ordenable>();
  // Cada vista recuerda sus columnas: la de la campaña (con gerente) y la de un gerente.
  const columnas = useColumnas(mostrarGerente ? "depositos-campana" : "depositos-gerente", mostrarGerente ? TODAS : SIN_GERENTE, OCULTAS_POR_DEFECTO);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [borrar, setBorrar] = useState<number[] | null>(null);
  const [mover, setMover] = useState<{ ids: number[]; origenes: number[] } | null>(null);
  const [editar, setEditar] = useState<FilaDeposito[] | null>(null);
  // Por tramos: se vuelve al primero al cambiar el orden. Sin IntersectionObserver no habría cómo avisar al bajar: todo.
  const [tramo, setTramo] = useState({ orden, n: TRAMO_FILAS });
  const limite = !hayObservador() ? Infinity : tramo.orden === orden ? tramo.n : TRAMO_FILAS;
  const [finEl, setFinEl] = useState<HTMLElement | null>(null);
  const masFilas = useCallback(() => setTramo((t) => ({ orden, n: (t.orden === orden ? t.n : TRAMO_FILAS) + TRAMO_FILAS })), [orden]);
  useAlLlegarAlFinal(finEl, limite, masFilas);
  const [barraEl, setBarraEl] = useState<HTMLElement | null>(null);
  const barraOculta = useFueraDeVista(barraEl);
  // En orden de fecha (el de siempre o al ordenar por ella) se agrupa por día; ordenada por otra columna, lista plana.
  const porDia = !orden || orden.key === "fecha";
  const antiguosPrimero = orden?.key === "fecha" && orden.dir === 1;
  // Sobre el orden base, para que los empates de cualquier columna (p. ej. la fecha) respeten el orden de registro:
  // lo más reciente arriba, salvo en "Antiguos primero", que va en orden cronológico también dentro del día.
  const ordenadas = useMemo(
    () => ordenar([...filas].sort(antiguosPrimero ? compareCronologico : compareRecientePrimero), COLUMNAS, orden),
    [filas, orden, antiguosPrimero],
  );
  const grupos = useMemo<GrupoDia<FilaDeposito>[]>(
    () => (porDia ? agruparPorDia(ordenadas) : [{ fecha: "", filas: ordenadas, totalBs: "", totalUsd: "" }]),
    [porDia, ordenadas],
  );
  const dias = useDiasPlegados(clave);
  const plegable = porDia && !filtrando;
  const plegado = (fecha: string) => plegable && dias.plegados.has(fecha);
  const todosPlegados = grupos.every((g) => dias.plegados.has(g.fecha));
  // Solo cuentan los marcados que siguen visibles (al filtrar se pueden ocultar).
  const elegidos = filas.filter((d) => marcados.has(d.id)).map((d) => d.id);
  const todos = filas.length > 0 && elegidos.length === filas.length;
  // Estable mientras no cambien las columnas: lo necesitan las filas memorizadas.
  const estadoColumnas = columnas.estado;
  const visibles = useMemo(
    () => (porDia ? columnasVisibles(estadoColumnas).filter((c) => !EN_FILA_DIA.includes(c)) : columnasVisibles(estadoColumnas)),
    [porDia, estadoColumnas],
  );

  const marcar = useCallback((ids: number[], si: boolean) => {
    setMarcados((m) => {
      const n = new Set(m);
      for (const id of ids) {
        if (si) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  }, []);

  const eliminar = useCallback(async (ids: number[]) => {
    try {
      avisarDepositosEliminados(await deleteDepositos(await getDb(), ids));
      setMarcados((m) => new Set([...m].filter((id) => !ids.includes(id))));
      invalidate();
    } catch (e) {
      reportError(e);
    } finally {
      setBorrar(null);
    }
  }, []);
  // Siempre se confirma antes de eliminar (también uno solo, desde su fila).
  const eliminarFila = useCallback((ids: number[]) => setBorrar(ids), []);

  const abrir = useCallback(
    (id: number) =>
      navigate(`/depositos/${id}`, {
        // ← / → en el depósito recorren esta lista, en este orden y con estos filtros.
        state: conRecorrido(
          conVolver(location, volverLabel),
          ordenadas.map((x) => x.id),
        ),
      }),
    [navigate, location, volverLabel, ordenadas],
  );

  if (filas.length === 0) return vacio ?? <Vacio texto="No hay depósitos." />;
  const etiquetas: Record<Col, string> = {
    fecha: "Fecha",
    gerente: "Gerente",
    banco: "Banco destino",
    bancoOrigen: "Banco origen",
    referencia: "Referencia",
    cuenta: "Cuenta destino",
    montoBs: "Monto Bs",
    tasa: "Tasa",
    usd: "USD",
    saldo: saldoLabel,
    observaciones: "Observaciones",
    comprobante: "Comprobante",
  };
  const head = (col: Col) =>
    col === "comprobante" ? (
      <TableHead key={col} className="w-9 pr-0" aria-label={etiquetas[col]} title={etiquetas[col]}>
        <ImageIcon className="ml-1.5 size-4" />
      </TableHead>
    ) : (
      <SortableHead key={col} col={col} orden={orden} onOrden={alternar} className={cn(NUMERICAS.includes(col) && "text-right")}>
        {etiquetas[col]}
      </SortableHead>
    );
  // En el pie se juntan las columnas sin total, incluidas la de selección y la de eliminar.
  const extra = soloLectura ? [] : (["accion"] as const);
  const pie = agruparPie<Col | "accion">([...extra, ...visibles, ...extra], CON_TOTAL);
  // La fila del día lleva aparte la casilla de selección; el resto se agrupa como el pie.
  const pieDia = agruparPie<Col | "accion">([...visibles, ...extra], CON_TOTAL);

  function moverElegidos() {
    const origenes = [...new Set(filas.filter((d) => marcados.has(d.id)).map((d) => d.asignacionId))];
    setMover({ ids: elegidos, origenes });
  }

  /**
   * Fila del día: queda pegada bajo el encabezado mientras se recorren sus depósitos, con la cantidad y los subtotales.
   * Un clic la pliega o despliega (salvo con búsqueda o filtros).
   */
  function filaDia(g: GrupoDia<FilaDeposito>) {
    const ids = g.filas.map((d) => d.id);
    const dia = nombreDia(g.fecha);
    const Chevron = plegado(g.fecha) ? ChevronRight : ChevronDown;
    const tasaImagen = g.filas[0].tasaImagenPath;
    const fecha = (
      <span className="text-xs font-semibold">
        {dia[0].toUpperCase() + dia.slice(1)} {formatFecha(g.fecha)}
      </span>
    );
    return (
      <TableRow className={cn("even:bg-transparent hover:bg-transparent", plegable && "cursor-pointer")} onClick={plegable ? () => dias.alternar(g.fecha) : undefined}>
        {!soloLectura && (
          <TableCell className={STICKY_DIA} onClick={(e) => e.stopPropagation()}>
            <Casilla
              aria-label={`Seleccionar los depósitos del ${formatFecha(g.fecha)}`}
              indeterminado={ids.some((id) => marcados.has(id)) && !ids.every((id) => marcados.has(id))}
              checked={ids.every((id) => marcados.has(id))}
              onChange={(e) => marcar(ids, e.target.checked)}
            />
          </TableCell>
        )}
        {pieDia.map((c, i) =>
          c.tipo === "total" ? (
            <TableCell key={i} className={cn(STICKY_DIA, num, "text-xs font-medium text-muted-foreground")}>
              {c.col === "montoBs" ? formatNumberVE(g.totalBs) : formatUsd(g.totalUsd)}
            </TableCell>
          ) : (
            <TableCell key={i} colSpan={c.span} className={cn(STICKY_DIA, "whitespace-nowrap")}>
              {c.tipo === "etiqueta" && (
                <div className="flex items-center gap-0.5">
                  {plegable ? (
                    // El clic lo atiende la fila; el botón da el foco con el teclado y el estado al lector de pantalla.
                    <button
                      type="button"
                      aria-expanded={!plegado(g.fecha)}
                      className="-ml-1 flex items-center gap-1 rounded-sm px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={(e) => {
                        e.stopPropagation();
                        dias.alternar(g.fecha);
                      }}
                    >
                      <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
                      {fecha}
                    </button>
                  ) : (
                    fecha
                  )}
                  {/* Junto a la fecha, pero fuera del botón de plegar: un botón no puede ir dentro de otro. */}
                  {tasaImagen && <CapturaTasa path={tasaImagen} />}
                  <span className="text-xs text-muted-foreground">
                    · {g.filas.length === 1 ? "1 depósito" : `${g.filas.length} depósitos`} · Tasa {formatTasa(g.filas[0].tasaValor)}
                  </span>
                </div>
              )}
            </TableCell>
          ),
        )}
      </TableRow>
    );
  }

  // Hasta `limite` depósitos (los días plegados no cuentan); lo que falta llega al bajar.
  const cuerpo: ReactNode[] = [];
  let dibujadas = 0;
  let pendientes = 0;
  for (const g of grupos) {
    const deDia = plegado(g.fecha) ? [] : g.filas;
    if (dibujadas >= limite && deDia.length > 0) {
      pendientes += deDia.length;
      continue;
    }
    const aqui = deDia.slice(0, limite - dibujadas);
    dibujadas += aqui.length;
    pendientes += deDia.length - aqui.length;
    cuerpo.push(
      <Fragment key={g.fecha || "todos"}>
        {porDia && filaDia(g)}
        {aqui.map((d) => (
          <FilaDepositoRow
            key={d.id}
            d={d}
            visibles={visibles}
            marcado={marcados.has(d.id)}
            soloLectura={soloLectura}
            onAbrir={abrir}
            onMarcar={marcar}
            onEliminar={eliminarFila}
          />
        ))}
      </Fragment>,
    );
  }

  const textoBorrar = descripcionBorrar(filas.filter((d) => borrar?.includes(d.id)));
  const conSeleccion = !soloLectura && elegidos.length > 0;
  const accionesSeleccion = (abajo: boolean) => (
    <div className="flex flex-1 items-center gap-3 rounded-md border bg-fila-hover px-3 py-1 text-sm" data-testid={abajo ? "seleccion-abajo" : undefined}>
      <span className="font-medium">{elegidos.length} seleccionado(s)</span>
      <Button size="sm" variant="destructive" onClick={() => setBorrar(elegidos)}>
        <Trash2 />
        Eliminar seleccionados
      </Button>
      <Button size="sm" variant="outline" onClick={moverElegidos}>
        <ArrowRightLeft />
        Mover a otro gerente…
      </Button>
      <Button size="sm" variant="outline" onClick={() => setEditar(filas.filter((d) => marcados.has(d.id)))}>
        <Pencil />
        Editar seleccionados…
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setMarcados(new Set())}>
        Quitar selección
      </Button>
    </div>
  );
  // Al bajar, la barra de lo marcado acompaña en el pie (sticky) para no tener que subir a buscarla.
  const seleccionAbajo = conSeleccion && barraOculta;

  // La tabla de un gerente lleva su propio color (franja, encabezado, pie y borde; index.css) para no confundirla al bajar con Todos los depósitos.
  return (
    <div className="space-y-2" data-vista-tabla={mostrarGerente ? undefined : "gerente"}>
      <div ref={setBarraEl} className="flex min-h-9 items-center gap-3">
        {conSeleccion && accionesSeleccion(false)}
        <div className="ml-auto flex items-center gap-2">
          {plegable && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                dias.plegar(
                  grupos.map((g) => g.fecha),
                  !todosPlegados,
                )
              }
            >
              {todosPlegados ? <ChevronsUpDown /> : <ChevronsDownUp />}
              {todosPlegados ? "Desplegar todos" : "Plegar todos"}
            </Button>
          )}
          {porDia && (
            <Button size="sm" variant="ghost" title="Cambiar el orden de los días" onClick={() => setOrden(antiguosPrimero ? null : { key: "fecha", dir: 1 })}>
              {antiguosPrimero ? <ArrowUp /> : <ArrowDown />}
              {antiguosPrimero ? "Antiguos primero" : "Recientes primero"}
            </Button>
          )}
          <ColumnasMenu
            estado={columnas.estado}
            etiquetas={etiquetas}
            onAlternar={columnas.alternar}
            onMover={columnas.mover}
            onSoltar={columnas.soltar}
            onRestablecer={columnas.restablecer}
            bloqueadas={porDia ? { fecha: "Agrupada por día, va en la fila del día", tasa: "Agrupada por día, va en la fila del día" } : undefined}
          />
        </div>
      </div>
      <Table contenedorClassName={cn(!mostrarGerente && "border-l-4 border-l-borde-vista-tabla")}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <td colSpan={visibles.length + extra.length * 2} data-testid="contexto-tabla" className="h-8 bg-contexto-tabla px-2 py-0 text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="truncate">
                  <span className="text-muted-foreground">{contexto.campana}</span>
                  <span className="mx-1.5 text-muted-foreground">{mostrarGerente ? "·" : "›"}</span>
                  <span className="font-semibold">{contexto.vista}</span>
                </span>
                <span className="whitespace-nowrap">
                  <span className="text-muted-foreground">{saldoLabel}</span>
                  <span className={cn("ml-1.5 font-semibold tabular-nums", new Decimal(contexto.saldo).isNegative() && "text-destructive")}>
                    {formatUsd(contexto.saldo)}
                  </span>
                </span>
              </div>
            </td>
          </TableRow>
          <TableRow className="hover:bg-transparent">
            {!soloLectura && (
              <TableHead className="w-8">
                <Casilla
                  aria-label="Seleccionar todos"
                  indeterminado={!todos && elegidos.length > 0}
                  checked={todos}
                  onChange={(e) => setMarcados(e.target.checked ? new Set(filas.map((d) => d.id)) : new Set())}
                />
              </TableHead>
            )}
            {visibles.map(head)}
            {!soloLectura && <TableHead className="w-10" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {cuerpo}
          {pendientes > 0 && (
            <TableRow ref={setFinEl} className="hover:bg-transparent">
              <TableCell colSpan={visibles.length + extra.length * 2} className="py-3 text-center text-xs text-muted-foreground">
                Mostrando {dibujadas} de {dibujadas + pendientes} depósitos
                <Button size="sm" variant="ghost" className="ml-2" onClick={() => setTramo({ orden, n: Infinity })}>
                  Mostrar todos
                </Button>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
        {(totales || seleccionAbajo) && (
          <TableFooter data-barra-inferior className={STICKY_PIE}>
            {seleccionAbajo && (
              <TableRow>
                <TableCell colSpan={visibles.length + extra.length * 2} className="py-1.5">
                  {accionesSeleccion(true)}
                </TableCell>
              </TableRow>
            )}
            {totales && (
              <TableRow>
                {pie.map((c, i) =>
                  c.tipo === "total" ? (
                    <TableCell key={i} className={num}>
                      {c.col === "montoBs" ? formatNumberVE(totales.totalBs) : formatUsd(totales.totalUsd)}
                    </TableCell>
                  ) : (
                    <TableCell key={i} colSpan={c.span} className="whitespace-nowrap">
                      {c.tipo === "etiqueta" && `Total ${totalDe} (${totales.cantidad} ${totales.cantidad === 1 ? "depósito" : "depósitos"})`}
                    </TableCell>
                  ),
                )}
              </TableRow>
            )}
          </TableFooter>
        )}
      </Table>
      <MoverDepositosDialog
        mover={mover}
        asignaciones={asignaciones}
        onOpenChange={(o) => !o && setMover(null)}
        onMovidos={(ids) => setMarcados((m) => new Set([...m].filter((id) => !ids.includes(id))))}
      />
      {/* Tras editar se suelta toda la selección (también lo marcado oculto por un filtro): al elegir otros no se suman. */}
      <EditarDepositosDialog depositos={editar} onOpenChange={(o) => !o && setEditar(null)} onEditados={() => setMarcados(new Set())} />
      <ConfirmDialog
        open={borrar !== null}
        onOpenChange={(o) => !o && setBorrar(null)}
        title={textoBorrar.titulo}
        description={textoBorrar.descripcion}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => (borrar ? eliminar(borrar) : undefined)}
      />
    </div>
  );
}
