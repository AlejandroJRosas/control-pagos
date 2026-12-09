import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChevronDown, CopyX, Download, FileSpreadsheet, FileText, FileUp, Images, ListChecks, Loader2, Lock, LockOpen, Merge, PackagePlus, Pencil, Plus, MessageCircle, Settings2, Share2, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { Aviso, Cargando, Vacio } from "@/components/Feedback";
import { EstadoBadge } from "@/components/EstadoBadge";
import { ResumenCards } from "@/components/ResumenCards";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { BotonConMotivo, MOTIVO_CERRADA } from "@/components/BotonConMotivo";
import { EnvioLoteDialog } from "./EnvioLoteDialog";
import { CompartirConsolidarDialog } from "./CompartirConsolidarDialog";
import { getDb } from "@/db";
import { loadCampanaData } from "@/db/queries/campanaData";
import { setEstadoCampana } from "@/db/repos/campanas";
import { deleteAsignacion } from "@/db/repos/asignaciones";
import { descripcionQuitar } from "./quitarGerente";
import { contarPendientesDepositos } from "@/db/repos/cola";
import { loadColisionesCampana, loadDuplicadosCampana } from "@/db/queries/duplicados";
import { buildCampanaView, type GerenteResumen } from "@/domain/campanaView";
import { formatPeriodo, todayIso } from "@/domain/dates";
import { buildCampanaWorkbook } from "@/export/campanaWorkbook";
import { buildCampanaPdf } from "@/export/campanaPdf";
import { archivoExcel, archivoPdf } from "@/export/fileName";
import { precargarPdfMake, savePdf } from "@/export/savePdf";
import { saveWorkbook } from "@/export/saveWorkbook";
import { invalidate, useData } from "@/hooks/useData";
import { useAtajo } from "@/hooks/useAtajo";
import { reportError } from "@/lib/reportError";
import { setCampanaActual } from "@/lib/campanaActual";
import { useOcultarSinPagos } from "@/lib/ocultarSinPagos";
import { rutaConsolidar } from "@/lib/rutaConsolidar";
import { abrirPaqueteDeDialogo } from "@/platform/paquete";
import { usePestanaUrl } from "@/lib/pestanaUrl";
import { CampanaFormDialog } from "@/features/campanas/CampanaFormDialog";
import { AsignacionFormDialog, type AsignacionEditable } from "./AsignacionFormDialog";
import { AgregarGerentesDialog } from "./AgregarGerentesDialog";
import { EliminarCampanaDialog } from "./EliminarCampanaDialog";
import { EstructuraTab } from "./EstructuraTab";
import { PorGerenteTab } from "./PorGerenteTab";
import { TodosDepositosTab } from "./TodosDepositosTab";
import { AvanceCampana } from "./AvanceCampana";
import { MetaFormDialog } from "./MetaFormDialog";
import { ColeccionesTab } from "./ColeccionesTab";
import { ColeccionFormDialog } from "./ColeccionFormDialog";
import { listMetas } from "@/db/repos/metas";
import { listColecciones, listFacturaItemsCampana } from "@/db/repos/colecciones";
import type { ColeccionResumen } from "@/domain/colecciones";
import type { Meta } from "@/domain/metas";

const PESTANAS = ["depositos", "gerentes", "estructura", "colecciones"] as const;

export function CampanaPage() {
  const campanaId = Number(useParams().campanaId);
  const { data, error } = useData(
    async (db) => {
      const d = await loadCampanaData(db, campanaId);
      const [metas, colecciones, facturaItems] = await Promise.all([
        listMetas(db, campanaId),
        listColecciones(db, campanaId),
        listFacturaItemsCampana(db, campanaId),
      ]);
      return { ...d, view: buildCampanaView(d.asignaciones, d.depositos), metas, colecciones, facturaItems };
    },
    [campanaId],
  );
  const { data: pendientes } = useData((db) => contarPendientesDepositos(db, campanaId), [campanaId]);
  const { data: duplicados } = useData(async (db) => (await loadDuplicadosCampana(db, campanaId)).length, [campanaId]);
  const { data: colisiones } = useData(async (db) => (await loadColisionesCampana(db, campanaId)).length, [campanaId]);
  const [tab, setTab] = usePestanaUrl(PESTANAS, "campana");
  const [editar, setEditar] = useState(false);
  const navigate = useNavigate();
  const [agregar, setAgregar] = useState(false);
  const [asig, setAsig] = useState<AsignacionEditable | null>(null);
  const [confirmEstado, setConfirmEstado] = useState(false);
  const [quitar, setQuitar] = useState<GerenteResumen | null>(null);
  const [eliminar, setEliminar] = useState(false);
  const [meta, setMeta] = useState<Meta | "nueva" | null>(null);
  const [coleccion, setColeccion] = useState<ColeccionResumen | "nueva" | null>(null);
  const [exportando, setExportando] = useState(false);
  const [ocultarSinPagos, setOcultarSinPagos] = useOcultarSinPagos();
  const [envio, setEnvio] = useState(false);
  const [compartir, setCompartir] = useState(false);

  const cerradaAtajo = data?.campana.estado !== "activa";
  useAtajo("n", () => navigate(`/campanas/${campanaId}/depositos/nuevo`), { activo: !cerradaAtajo });
  useAtajo("l", () => navigate(`/campanas/${campanaId}/lote`), { activo: !cerradaAtajo });

  async function consolidarDesdeArchivo() {
    try {
      const carpeta = await abrirPaqueteDeDialogo();
      if (carpeta) navigate(rutaConsolidar(carpeta, campanaId));
    } catch (e) {
      reportError(e);
    }
  }

  const existe = data !== undefined;
  useEffect(() => {
    if (existe) setCampanaActual(campanaId);
  }, [existe, campanaId]);

  if (!data) return <Cargando error={error} />;
  const { campana, view, asignaciones } = data;
  const jefes = new Map(asignaciones.map((a) => [a.id, a.jefeId]));
  const cerrada = campana.estado === "cerrada";

  async function cambiarEstado() {
    try {
      await setEstadoCampana(await getDb(), campanaId, cerrada ? "activa" : "cerrada");
      toast.success(cerrada ? "Campaña reabierta" : "Campaña cerrada");
      invalidate();
    } catch (e) {
      reportError(e);
    } finally {
      setConfirmEstado(false);
    }
  }

  async function quitarGerente(g: GerenteResumen) {
    try {
      await deleteAsignacion(await getDb(), g.asignacionId);
      toast.success(`${g.gerenteNombre} quitado de la campaña`);
      invalidate();
    } catch (e) {
      reportError(e);
    } finally {
      setQuitar(null);
    }
  }

  /** Mientras se exporta, el menú queda deshabilitado: generar el PDF tarda unos segundos la primera vez. */
  async function conExportando(guardar: (avisar: (texto: string) => void) => Promise<boolean>, mensaje: string) {
    setExportando(true);
    let aviso: string | number | undefined;
    try {
      const guardado = await guardar((texto) => (aviso = toast.loading(texto)));
      if (guardado) toast.success(mensaje, { id: aviso });
    } catch (e) {
      if (aviso !== undefined) toast.dismiss(aviso);
      reportError(e, "Exportar");
    } finally {
      setExportando(false);
    }
  }

  // Con duplicados sin resolver (o mientras se cuentan) no se exporta: los totales saldrían inflados.
  const exportable = duplicados === 0;
  const opciones = { ocultarSinPagos, metas: data.metas };
  const sinPagos = view.gerentes.filter((g) => g.cantidad === 0).length;
  const exportar = () =>
    conExportando(() => saveWorkbook(buildCampanaWorkbook(campana, view, new Date(), opciones), archivoExcel([campana.nombre], todayIso())), "Excel guardado");
  const exportarPdf = () =>
    conExportando(
      (avisar) => savePdf(buildCampanaPdf(campana, view, new Date(), opciones), archivoPdf([campana.nombre], todayIso()), () => avisar("Generando PDF…")),
      "PDF guardado",
    );

  return (
    <div className="space-y-6">
      <PageHeader
        migas={[{ to: "/campanas", label: "Campañas" }]}
        title={
          <span className="flex items-center gap-3">
            {campana.nombre}
            <EstadoBadge estado={campana.estado} />
          </span>
        }
        subtitle={formatPeriodo(campana.fechaInicio, campana.fechaFin)}
        actions={
          <>
            {!!pendientes && (
              <Link to={`/campanas/${campanaId}/revision`} className={buttonVariants({ variant: "secondary" })}>
                <ListChecks />
                Revisar pendientes ({pendientes})
              </Link>
            )}
            {/* Al abrir el menú se va cargando pdfmake, para que el PDF salga más rápido. */}
            <BotonConMotivo motivo={duplicados ? "Resuelve los depósitos duplicados para exportar" : undefined}>
              <DropdownMenu onOpenChange={(abierto) => abierto && void precargarPdfMake().catch(() => {})}>
                <DropdownMenuTrigger render={<Button variant="outline" disabled={exportando || !exportable} />}>
                  {exportando ? <Loader2 className="animate-spin" /> : <Download />}
                  {exportando ? "Exportando…" : "Exportar"}
                  <ChevronDown data-icon="inline-end" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-48">
                  <DropdownMenuItem onClick={() => void exportar()}>
                    <FileSpreadsheet />
                    Excel (.xlsx)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void exportarPdf()}>
                    <FileText />
                    PDF (.pdf)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {/* El resumen sigue con todos; solo se quitan sus páginas u hojas. */}
                  <DropdownMenuCheckboxItem checked={ocultarSinPagos} onCheckedChange={setOcultarSinPagos}>
                    Ocultar gerentes sin pagos{sinPagos > 0 && ` (${sinPagos})`}
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </BotonConMotivo>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />}>
                <Settings2 />
                Campaña
                <ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-48">
                <DropdownMenuItem disabled={view.gerentes.length === 0} onClick={() => setEnvio(true)}>
                  <MessageCircle />
                  Enviar estados de cuenta
                </DropdownMenuItem>
                <DropdownMenuItem disabled={view.gerentes.length === 0} onClick={() => setCompartir(true)}>
                  <Share2 />
                  Compartir para consolidar
                </DropdownMenuItem>
                <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
                  <DropdownMenuItem disabled={cerrada} onClick={() => void consolidarDesdeArchivo()}>
                    <Merge />
                    Consolidar desde archivo…
                  </DropdownMenuItem>
                </BotonConMotivo>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={cerrada} onClick={() => setEditar(true)}>
                  <Pencil />
                  Editar datos
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setConfirmEstado(true)}>
                  {cerrada ? <LockOpen /> : <Lock />}
                  {cerrada ? "Reabrir campaña" : "Cerrar campaña"}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" disabled={cerrada} onClick={() => setEliminar(true)}>
                  <Trash2 />
                  Eliminar campaña
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
              <Button variant="outline" disabled={cerrada} onClick={() => setAgregar(true)}>
                <UserPlus />
                Agregar gerentes
              </Button>
            </BotonConMotivo>
            <BotonConMotivo motivo={cerrada ? MOTIVO_CERRADA : undefined}>
              <div className="flex">
                <Button disabled={cerrada} title="N" className="rounded-r-none" onClick={() => navigate(`/campanas/${campanaId}/depositos/nuevo`)}>
                  <Plus />
                  Registrar depósito
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={cerrada}
                    render={
                      <Button size="icon" aria-label="Más formas de cargar depósitos" className="rounded-l-none border-l border-l-primary-foreground/25" />
                    }
                  >
                    <ChevronDown />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto min-w-48">
                    <DropdownMenuItem title="También puedes soltar las imágenes en cualquier parte" onClick={() => navigate(`/campanas/${campanaId}/lote`)}>
                      <Images />
                      Subir lote
                      <DropdownMenuShortcut>L</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate(`/campanas/${campanaId}/importar`)}>
                      <FileUp />
                      Importar Excel
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </BotonConMotivo>
          </>
        }
      />
      {cerrada && <Aviso>La campaña está cerrada: solo lectura. Reábrela para hacer cambios.</Aviso>}
      {!!duplicados && (
        <Aviso tono="warning">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Hay {duplicados === 1 ? "1 grupo" : `${duplicados} grupos`} de depósitos duplicados (mismo banco y referencia). Deja uno solo en cada grupo para poder
              exportar.
            </span>
            <Link to={`/campanas/${campanaId}/duplicados`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <CopyX />
              Revisar duplicados
            </Link>
          </div>
        </Aviso>
      )}
      {!!colisiones && (
        <Aviso tono="warning">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Hay {colisiones === 1 ? "1 grupo" : `${colisiones} grupos`} de posibles repetidos (misma referencia en bancos distintos).
            </span>
            <Link to={`/campanas/${campanaId}/duplicados?tab=colisiones`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <CopyX />
              Revisar posibles repetidos
            </Link>
          </div>
        </Aviso>
      )}
      {view.gerentes.length === 0 ? (
        cerrada ? (
          data.colecciones.length > 0 ? (
            <div className="space-y-6">
              <Vacio texto="La campaña no tiene gerentes." />
              <ColeccionesTab colecciones={data.colecciones} items={data.facturaItems} cerrada onNueva={() => setColeccion("nueva")} onEditar={setColeccion} />
            </div>
          ) : (
            <Vacio texto="La campaña no tiene gerentes." />
          )
        ) : data.colecciones.length > 0 ? (
          <div className="space-y-6">
            <InicioCampana
              onAgregar={() => setAgregar(true)}
              onImportar={() => navigate(`/campanas/${campanaId}/importar`)}
              onColeccion={() => setColeccion("nueva")}
            />
            <ColeccionesTab colecciones={data.colecciones} items={data.facturaItems} cerrada={false} onNueva={() => setColeccion("nueva")} onEditar={setColeccion} />
          </div>
        ) : (
          <InicioCampana
            onAgregar={() => setAgregar(true)}
            onImportar={() => navigate(`/campanas/${campanaId}/importar`)}
            onColeccion={() => setColeccion("nueva")}
          />
        )
      ) : (
        <>
          <ResumenCards resumen={view.total} etiquetaAsignado="Saldo general" sinAvance />
          <AvanceCampana
            campana={campana}
            total={view.total}
            metas={data.metas}
            hoy={todayIso()}
            cerrada={cerrada}
            onAgregar={() => setMeta("nueva")}
            onEditar={setMeta}
            gerentes={view.gerentes}
            onVerGerentes={(id) => navigate(`/campanas/${campanaId}?tab=gerentes&meta=${id}`)}
          />
          <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
            <TabsList>
              <TabsTrigger value="depositos">Todos los depósitos ({view.depositos.length})</TabsTrigger>
              <TabsTrigger value="gerentes">Por gerente ({view.gerentes.length})</TabsTrigger>
              <TabsTrigger value="estructura">Estructura</TabsTrigger>
              <TabsTrigger value="colecciones">Colecciones ({data.colecciones.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="gerentes">
              <PorGerenteTab
                campanaId={campanaId}
                gerentes={view.gerentes}
                jefes={jefes}
                metas={data.metas}
                hoy={todayIso()}
                cerrada={cerrada}
                onEditarSaldo={(g) =>
                  setAsig({ id: g.asignacionId, campanaId, gerenteNombre: g.gerenteNombre, saldoUsd: g.asignado, jefeId: jefes.get(g.asignacionId) ?? null })
                }
                onQuitar={setQuitar}
                onAgregar={() => setAgregar(true)}
              />
            </TabsContent>
            <TabsContent value="estructura">
              <EstructuraTab campanaId={campanaId} gerentes={view.gerentes} jefes={jefes} cerrada={cerrada} />
            </TabsContent>
            <TabsContent value="depositos">
              <TodosDepositosTab campanaId={campanaId} campanaNombre={campana.nombre} view={view} cerrada={cerrada} asignaciones={data.asignaciones} />
            </TabsContent>
            <TabsContent value="colecciones">
              <ColeccionesTab
                colecciones={data.colecciones}
                items={data.facturaItems}
                cerrada={cerrada}
                onNueva={() => setColeccion("nueva")}
                onEditar={setColeccion}
              />
            </TabsContent>
          </Tabs>
        </>
      )}

      <CampanaFormDialog campana={campana} open={editar} onOpenChange={setEditar} />
      <EliminarCampanaDialog campana={campana} open={eliminar} onOpenChange={setEliminar} />
      <MetaFormDialog
        campanaId={campanaId}
        meta={meta}
        asignado={view.total.asignado}
        fechaSugerida={campana.fechaFin ?? ""}
        onOpenChange={(o) => !o && setMeta(null)}
      />
      <ColeccionFormDialog campanaId={campanaId} coleccion={coleccion} onOpenChange={(o) => !o && setColeccion(null)} />
      <AgregarGerentesDialog
        campanaId={campanaId}
        gerentesEnCampana={asignaciones.map((a) => a.gerenteId)}
        open={agregar}
        onOpenChange={setAgregar}
      />
      <AsignacionFormDialog
        asignacion={asig}
        companeros={asignaciones.map((a) => ({ id: a.id, gerenteNombre: a.gerenteNombre }))}
        jefes={jefes}
        onOpenChange={(open) => !open && setAsig(null)} />
      <ConfirmDialog
        open={confirmEstado}
        onOpenChange={setConfirmEstado}
        title={cerrada ? "Reabrir campaña" : "Cerrar campaña"}
        description={
          cerrada ? "La campaña volverá a aceptar cambios." : "La campaña quedará de solo lectura: no se podrán registrar, editar ni eliminar depósitos."
        }
        confirmLabel={cerrada ? "Reabrir" : "Cerrar"}
        onConfirm={cambiarEstado}
      />
      <ConfirmDialog
        open={quitar !== null}
        onOpenChange={(o) => !o && setQuitar(null)}
        title="Quitar gerente"
        description={quitar ? descripcionQuitar(quitar.gerenteNombre, quitar.asignacionId, asignaciones) : ""}
        confirmLabel="Quitar"
        destructive
        onConfirm={() => (quitar ? quitarGerente(quitar) : undefined)}
      />
      <EnvioLoteDialog campanaId={campanaId} open={envio} onOpenChange={setEnvio} />
      <CompartirConsolidarDialog campanaId={campanaId} open={compartir} onOpenChange={setCompartir} />
    </div>
  );
}

const PASOS = [
  { titulo: "Agrega los gerentes", texto: "Elige quiénes participan (puedes filtrarlos por etiqueta) y el saldo a pagar en USD de cada uno." },
  { titulo: "Registra sus depósitos", texto: "Uno a uno, subiendo un lote de comprobantes o importando sus Excel." },
  { titulo: "Sigue los saldos", texto: "Lo pagado y lo que falta por gerente, listo para enviar por WhatsApp o exportar." },
];

/** Campaña sin gerentes: no hay nada que mostrar todavía, así que se explica por dónde empezar. */
function InicioCampana({ onAgregar, onImportar, onColeccion }: { onAgregar: () => void; onImportar: () => void; onColeccion: () => void }) {
  return (
    <section aria-labelledby="inicio-campana" className="grid justify-items-center gap-6 rounded-xl border border-dashed px-6 py-12 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
        <UserPlus className="size-6" />
      </div>
      <div className="grid gap-1.5">
        <h2 id="inicio-campana" className="text-lg font-semibold">
          Empieza agregando gerentes
        </h2>
        <p className="max-w-md text-sm text-muted-foreground">La campaña todavía está vacía. Para registrar depósitos, primero agrega a los gerentes que participan.</p>
      </div>
      <ol className="grid w-full max-w-3xl gap-3 text-left sm:grid-cols-3">
        {PASOS.map((p, i) => (
          <li key={p.titulo} className="flex gap-3 rounded-lg bg-muted/50 p-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-background text-xs font-semibold tabular-nums ring-1 ring-border">{i + 1}</span>
            <div className="grid gap-0.5">
              <span className="text-sm font-medium">{p.titulo}</span>
              <span className="text-xs text-muted-foreground">{p.texto}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={onAgregar}>
          <UserPlus />
          Agregar gerentes
        </Button>
        <Button variant="outline" onClick={onColeccion}>
          <PackagePlus />
          Registrar colecciones
        </Button>
        <Button variant="outline" onClick={onImportar}>
          <FileUp />
          Importar Excel
        </Button>
      </div>
    </section>
  );
}
