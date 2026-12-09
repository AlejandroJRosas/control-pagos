import { useMemo, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { Archive, Check, Database, Download, GraduationCap, Info, MessageSquare, Moon, RefreshCw, RotateCcw, SlidersHorizontal, Sun, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { nombreLegible } from "@/domain/texto";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { Cargando, Vacio } from "@/components/Feedback";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SortableHead, useOrden } from "@/components/SortableHead";
import { ListaNovedades } from "@/components/Novedades";
import { getDb } from "@/db";
import { createBackup, getDataPaths, listBackups, restoreBackup, type BackupInfo } from "@/platform/backup";
import { abrirAvisoActualizacion, buscarActualizacion, useActualizacion, useRevisadoEn } from "@/platform/actualizacion";
import { formatFecha, sumarDias, todayIso } from "@/domain/dates";
import { formatNumberVE } from "@/domain/money";
import { invalidate, useData } from "@/hooks/useData";
import { reportError } from "@/lib/reportError";
import { ordenar, type Columnas } from "@/lib/orden";
import { NOVEDADES } from "@/lib/novedades";
import { usePestanaUrl } from "@/lib/pestanaUrl";
import { MODOS, TEMAS, setModo, setTema, useModo, useTema } from "@/lib/tema";
import { cn } from "@/lib/utils";
import { abrirTutorial, setTutorialActivado, useTutorialActivado } from "@/lib/tutorial";
import { CopiaDrive } from "./CopiaDrive";
import { MensajesWhatsApp } from "./MensajesWhatsApp";
import { AvisoCumpleanosCard } from "./AvisoCumpleanosCard";
import { CuentasDestinoCard } from "./CuentasDestinoCard";
import { CompletarBancoDestinoCard } from "./CompletarBancoDestinoCard";

const tamano = (bytes: number) =>
  bytes < 1024 * 1024 ? `${formatNumberVE(bytes / 1024, 0)} KB` : `${formatNumberVE(bytes / 1024 / 1024, 1)} MB`;

type Col = "archivo" | "fecha" | "tamano";
const COLUMNAS: Columnas<BackupInfo, Col> = {
  archivo: { tipo: "texto", valor: (b) => b.name },
  fecha: { tipo: "numero", valor: (b) => b.modifiedMs },
  tamano: { tipo: "numero", valor: (b) => b.sizeBytes },
};

/** Secciones del menú lateral (al estilo de la Configuración de Windows); la elegida va en `?tab=`. */
const SECCIONES: { id: string; nombre: string; descripcion: string; icono: LucideIcon }[] = [
  { id: "general", nombre: "General", descripcion: "Colores de la app, el tutorial y las variantes de las cuentas destino.", icono: SlidersHorizontal },
  { id: "datos", nombre: "Datos y respaldos", descripcion: "Dónde se guardan los datos, los respaldos y la copia en Google Drive.", icono: Database },
  { id: "mensajes", nombre: "Mensajes y avisos", descripcion: "Mensajes de WhatsApp y aviso de cumpleaños.", icono: MessageSquare },
  { id: "acerca", nombre: "Acerca de", descripcion: "Versión instalada, actualizaciones e historial de cambios.", icono: Info },
];
const PESTANAS = SECCIONES.map((s) => s.id);

export function ConfiguracionPage() {
  const { data, error } = useData(
    async () => ({ paths: await getDataPaths(), backups: await listBackups(), version: await getVersion() }),
    [],
  );
  const [restaurar, setRestaurar] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { orden, alternar } = useOrden<Col>();
  const [seccion, setSeccion] = usePestanaUrl(PESTANAS);
  const backups = useMemo(() => ordenar(data?.backups ?? [], COLUMNAS, orden), [data, orden]);

  async function respaldar() {
    const dest = await save({ defaultPath: `${nombreLegible(["Respaldo Control de Pagos"], todayIso())}.zip`, filters: [{ name: "Respaldo", extensions: ["zip"] }] });
    if (!dest) return;
    setBusy(true);
    try {
      await createBackup(await getDb(), dest);
      toast.success("Respaldo creado");
      invalidate();
    } catch (e) {
      reportError(e, "Respaldo");
    } finally {
      setBusy(false);
    }
  }

  async function elegirArchivo() {
    const p = await open({ multiple: false, directory: false, filters: [{ name: "Respaldo", extensions: ["zip"] }] });
    if (typeof p === "string") setRestaurar(p);
  }

  async function confirmarRestaurar() {
    if (!restaurar) return;
    setBusy(true);
    try {
      await restoreBackup(restaurar);
      window.location.reload();
    } catch (e) {
      reportError(e, "Restaurar");
      setBusy(false);
      setRestaurar(null);
      invalidate();
    }
  }

  if (!data) return <Cargando error={error} />;

  return (
    <div>
      <PageHeader title="Configuración" />
      <Tabs orientation="vertical" value={seccion} onValueChange={(v) => setSeccion(String(v))} className="flex-row items-start gap-6">
        <TabsList aria-label="Secciones" className="sticky top-0 h-auto w-52 shrink-0 flex-col items-stretch gap-0.5 bg-transparent p-0">
          {SECCIONES.map(({ id, nombre, icono: Icono }) => (
            <TabsTrigger
              key={id}
              value={id}
              className="h-auto justify-start gap-2.5 px-3 py-2 data-active:bg-muted data-active:shadow-none hover:bg-fila-hover dark:data-active:border-transparent"
            >
              <Icono />
              {nombre}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="general" className="min-w-0 space-y-6">
          <Encabezado id="general" />
          <Apariencia />
          <TutorialCard />
          <CuentasDestinoCard />
        </TabsContent>
        <TabsContent value="datos" className="min-w-0 space-y-6">
          <Encabezado id="datos" />
          <Card>
            <CardHeader>
              <CardTitle>Datos</CardTitle>
              <CardDescription>Todo se guarda en esta computadora.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-1 text-sm">
              <div>
                <span className="text-muted-foreground">Base de datos: </span>
                <code>{data.paths.dbPath}</code>
              </div>
              <div>
                <span className="text-muted-foreground">Imágenes: </span>
                <code>{data.paths.imagesDir}</code>
              </div>
              <div>
                <span className="text-muted-foreground">Respaldos: </span>
                <code>{data.paths.backupsDir}</code>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Respaldos</CardTitle>
              <CardDescription>
                Un respaldo (.zip) incluye la base de datos y todas las imágenes. Cada día se crea uno automático y se conservan los últimos 7. Las copias que se hacen antes de restaurar o eliminar una campaña se guardan 30 días (siempre quedan al menos las 5 más recientes).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Button onClick={respaldar} disabled={busy}>
                  <Archive />
                  Crear respaldo…
                </Button>
                <Button variant="outline" onClick={elegirArchivo} disabled={busy}>
                  <RotateCcw />
                  Restaurar desde archivo…
                </Button>
              </div>
              {data.backups.length === 0 ? (
                <Vacio texto="Aún no hay respaldos en la carpeta de respaldos." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <SortableHead col="archivo" orden={orden} onOrden={alternar}>
                        Archivo
                      </SortableHead>
                      <SortableHead col="fecha" orden={orden} onOrden={alternar}>
                        Fecha
                      </SortableHead>
                      <SortableHead col="tamano" orden={orden} onOrden={alternar} className="text-right">
                        Tamaño
                      </SortableHead>
                      <TableHead className="text-right">Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {backups.map((b) => (
                      <TableRow key={b.path}>
                        <TableCell className="font-mono text-xs">{b.name}</TableCell>
                        <TableCell>{new Date(b.modifiedMs).toLocaleString("es-VE")}</TableCell>
                        <TableCell className="text-right tabular-nums">{tamano(b.sizeBytes)}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRestaurar(b.path)}>
                            Restaurar
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <CompletarBancoDestinoCard />
          <CopiaDrive />
        </TabsContent>
        <TabsContent value="mensajes" className="min-w-0 space-y-6">
          <Encabezado id="mensajes" />
          <MensajesWhatsApp />
          <AvisoCumpleanosCard />
        </TabsContent>
        <TabsContent value="acerca" className="min-w-0 space-y-6">
          <Encabezado id="acerca" />
          <Actualizaciones version={data.version} />
          <Historial version={data.version} />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={restaurar !== null}
        onOpenChange={(o) => {
          if (!o && !busy) setRestaurar(null);
        }}
        title="Restaurar respaldo"
        description="Se reemplazarán TODOS los datos actuales (depósitos, tasas, imágenes) por los del respaldo. Antes se guardará automáticamente una copia de los datos actuales en la carpeta de respaldos."
        confirmLabel="Restaurar"
        destructive
        onConfirm={confirmarRestaurar}
      />
    </div>
  );
}

function Encabezado({ id }: { id: string }) {
  const s = SECCIONES.find((x) => x.id === id)!;
  return (
    <div>
      <h2 className="text-xl font-semibold">{s.nombre}</h2>
      <p className="text-sm text-muted-foreground">{s.descripcion}</p>
    </div>
  );
}

function Historial({ version }: { version: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Historial de cambios</CardTitle>
        <CardDescription>Lo nuevo de cada versión, la más reciente primero.</CardDescription>
      </CardHeader>
      <CardContent>
        {NOVEDADES.length === 0 ? <Vacio texto="Esta compilación no trae el historial de cambios." /> : <ListaNovedades novedades={NOVEDADES} instalada={version} />}
      </CardContent>
    </Card>
  );
}

function Actualizaciones({ version }: { version: string }) {
  const [buscando, setBuscando] = useState(false);
  const { update } = useActualizacion();
  const revisado = useRevisadoEn();

  async function buscar() {
    setBuscando(true);
    try {
      await buscarActualizacion();
    } catch (e) {
      reportError(e, "No se pudo buscar actualizaciones (¿hay internet?)");
    } finally {
      setBuscando(false);
    }
  }

  const estado = buscando
    ? { icono: <IconoEstado tono="neutro" girando />, titulo: "Buscando actualizaciones…", detalle: "Un momento." }
    : update
      ? { icono: <IconoEstado tono="nueva" />, titulo: `Hay una versión nueva: ${update.version}`, detalle: "Antes de instalar se guarda un respaldo de los datos." }
      : revisado
        ? { icono: <IconoEstado tono="al-dia" />, titulo: "Estás al día", detalle: `Última comprobación: ${cuando(revisado)}` }
        : { icono: <IconoEstado tono="neutro" />, titulo: "Buscar actualizaciones", detalle: "Al abrir la app se revisa si hay una versión nueva (hace falta internet)." };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Actualizaciones</CardTitle>
        <CardDescription>Versión instalada: {version}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        {estado.icono}
        <div className="min-w-0 flex-1" aria-live="polite">
          <div className="text-lg font-semibold">{estado.titulo}</div>
          <div className="text-sm text-muted-foreground">{estado.detalle}</div>
        </div>
        <div className="flex gap-2">
          {update && !buscando && (
            <Button onClick={abrirAvisoActualizacion}>
              <Download />
              Ver la actualización
            </Button>
          )}
          <Button variant="outline" onClick={() => void buscar()} disabled={buscando}>
            <RefreshCw className={cn(buscando && "animate-spin")} />
            Buscar actualizaciones
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Ícono al estilo de Windows Update: flechas en círculo, con una marca verde si está al día. */
function IconoEstado({ tono, girando = false }: { tono: "al-dia" | "nueva" | "neutro"; girando?: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        "relative grid size-14 shrink-0 place-items-center rounded-full",
        tono === "al-dia" && "bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400",
        tono === "nueva" && "bg-primary/10 text-primary",
        tono === "neutro" && "bg-muted text-muted-foreground",
      )}
    >
      {tono === "nueva" ? <Download className="size-7" /> : <RefreshCw className={cn("size-7", girando && "animate-spin")} />}
      {tono === "al-dia" && (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-6 place-items-center rounded-full bg-emerald-500 text-white ring-2 ring-card">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      )}
    </div>
  );
}

/** "hoy, 10:32 a. m.", "ayer, …" o la fecha. */
function cuando(d: Date): string {
  const hora = d.toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit" });
  const dia = todayIso(d);
  const hoy = todayIso();
  const etiqueta = dia === hoy ? "hoy" : dia === sumarDias(hoy, -1) ? "ayer" : formatFecha(dia);
  return `${etiqueta}, ${hora}`;
}

function Apariencia() {
  const tema = useTema();
  const modo = useModo();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Apariencia</CardTitle>
        <CardDescription>Modo claro u oscuro y color principal de botones, barra lateral y barras de avance.</CardDescription>
      </CardHeader>
      <CardContent className="flex gap-2">
        {MODOS.map((m) => {
          const Icono = m.id === "oscuro" ? Moon : Sun;
          return (
            <Button key={m.id} variant={modo === m.id ? "default" : "outline"} aria-pressed={modo === m.id} onClick={() => setModo(m.id)}>
              <Icono />
              {m.nombre}
            </Button>
          );
        })}
      </CardContent>
      <CardContent className="flex flex-wrap gap-3">
        {TEMAS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTema(t.id)}
            aria-pressed={tema === t.id}
            className={cn(
              "flex w-20 flex-col items-center gap-1.5 rounded-lg p-2 text-xs transition-colors hover:bg-accent",
              tema === t.id && "bg-muted font-medium",
            )}
          >
            <span
              className={cn(
                "flex size-9 items-center justify-center rounded-full ring-1 ring-foreground/10",
                tema === t.id && "ring-2 ring-foreground/60 ring-offset-2 ring-offset-background",
              )}
              style={{ background: t.muestra }}
            >
              {tema === t.id && <Check className={cn("size-4", t.id === "neutro" ? "text-white" : "text-foreground/70")} />}
            </span>
            {t.nombre}
          </button>
        ))}
      </CardContent>
    </Card>
  );
}

function TutorialCard() {
  const activado = useTutorialActivado();
  return (
    <Card data-tour="tutorial-config">
      <CardHeader>
        <CardTitle>Tutorial</CardTitle>
        <CardDescription>Recorrido por las opciones de la app para quien la usa por primera vez. Activado, se abre solo al iniciar la app hasta que se termina.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={activado} onChange={(e) => setTutorialActivado(e.target.checked)} />
          Mostrar el tutorial al abrir la app
        </label>
        <Button variant="outline" onClick={abrirTutorial}>
          <GraduationCap />
          Ver el tutorial ahora
        </Button>
      </CardContent>
    </Card>
  );
}
