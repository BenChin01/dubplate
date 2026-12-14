import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, Album02Icon, FingerPrintIcon, LinkSquare02Icon, RefreshIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import type { AlbumSummary, ClusterSummary } from "@shared/types"
import { AlbumDialog } from "@/components/album-dialog"
import { AlbumWorkspace } from "@/components/album-workspace"
import { MusicBrainzDialog } from "@/components/track-decision"
import { PageHeader } from "@/components/app-shell"
import { QueryError } from "@/components/query-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

function AlbumCard({ album, onOpen }: { album: AlbumSummary; onOpen: () => void }) {
  const ready = album.toApprove === 0
  return (
    <li className="bg-card flex gap-3 rounded-2xl border p-3">
      <div className="bg-muted size-20 shrink-0 overflow-hidden rounded-lg border">
        {album.cover ? (
          <img src={api.artUrlFor(album.cover.trackId, album.cover.which, album.cover.hash, 160)} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <HugeiconsIcon icon={Album02Icon} strokeWidth={1.5} className="text-muted-foreground size-full p-5" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="font-medium break-words">{album.title}</div>
        {album.artist && <div className="text-muted-foreground text-sm break-words">{album.artist}</div>}
        <div className="text-muted-foreground truncate text-xs" title={`${album.library}/${album.folder}`}>
          {album.library} / {album.folder || "(top of the library)"}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{album.tracks} tracks</Badge>
          {album.toApprove > 0 && <Badge variant="secondary">{album.toApprove} to approve</Badge>}
          {album.approved > 0 && <Badge variant="outline">{album.approved} approved</Badge>}
          {album.done > 0 && <Badge variant="outline">{album.done} cut</Badge>}
          {album.locked && <Badge variant="outline">kept together</Badge>}
        </div>
      </div>
      <div className="flex shrink-0 items-start">
        <Button size="sm" variant={ready ? "outline" : "default"} onClick={onOpen}>
          {!ready && <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />}
          {ready ? "Open" : "Review & approve"}
        </Button>
      </div>
    </li>
  )
}

type View = "groups" | "to-approve" | "all"

const GROUP_ORDER: ClusterSummary["kind"][] = ["album", "set", "unknown"]

const GROUP_TITLES: Record<ClusterSummary["kind"], string> = {
  album: "Albums",
  set: "Sets, clashes & tapes",
  unknown: "Not known yet",
}

/** "Artist - Album", or the album alone when there's no artist. */
function groupTitle(c: ClusterSummary): string {
  const text = [c.artist, c.album].filter(Boolean).join(" - ")
  return text || (c.kind === "unknown" ? "(not known yet)" : "(untitled)")
}

const clusterKey = (c: ClusterSummary) => `${c.libraryId}:${c.key}`

/** One group of a library's files: what it is, how many, and how much is still to approve. */
function GroupRow({ cluster, selected, onPick }: { cluster: ClusterSummary; selected: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={cn("bg-card hover:bg-muted/60 w-full rounded-xl border p-2 text-left text-sm", selected && "border-primary bg-muted")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate" title={groupTitle(cluster)}>
          {groupTitle(cluster)}
        </span>
        <span className="text-muted-foreground shrink-0 text-xs">{cluster.tracks}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {cluster.toApprove > 0 ? <Badge variant="secondary">{cluster.toApprove} to approve</Badge> : <Badge variant="outline">done</Badge>}
      </div>
    </button>
  )
}

/** One kind of group: a small heading, a count, and its rows (the first `limit`, more on demand). */
function GroupSection({
  kind,
  clusters,
  q,
  selectedKey,
  onPick,
}: {
  kind: ClusterSummary["kind"]
  clusters: ClusterSummary[]
  q: string
  selectedKey: string | null
  onPick: (c: ClusterSummary) => void
}) {
  const [limit, setLimit] = useState(200)
  const needle = q.trim().toLowerCase()
  const rows = clusters.filter((c) => c.kind === kind && (!needle || groupTitle(c).toLowerCase().includes(needle)))
  const shown = rows.slice(0, limit)
  return (
    <div className="space-y-1.5">
      <div className="text-muted-foreground flex items-baseline justify-between gap-2 text-xs">
        <span>{GROUP_TITLES[kind]}</span>
        <span>{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">Nothing here.</p>
      ) : (
        <div className="space-y-1">
          {shown.map((c) => (
            <GroupRow key={clusterKey(c)} cluster={c} selected={selectedKey === clusterKey(c)} onPick={() => onPick(c)} />
          ))}
          {rows.length > shown.length && (
            <Button size="xs" variant="ghost" onClick={() => setLimit((n) => n + 200)}>
              Show more ({rows.length - shown.length} left)
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** Albums: each record's tracks tagged together, and approved with one OK. */
export default function AlbumsPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["albums"], queryFn: api.albums })
  const clusterQuery = useQuery({ queryKey: ["clusters"], queryFn: api.clusters })
  const [view, setView] = useState<View>("groups")
  const [q, setQ] = useState("")
  const [picked, setPicked] = useState<ClusterSummary | null>(null)
  const [mbOpen, setMbOpen] = useState(false)
  const [open, setOpen] = useState<AlbumSummary | null>(null)
  const list = (data ?? []).filter((a) => view === "all" || a.toApprove > 0)
  const waiting = (data ?? []).filter((a) => a.toApprove > 0).length
  const clusters = clusterQuery.data ?? []
  const pickedKey = picked ? clusterKey(picked) : null
  const isAlbum = picked?.kind === "album"
  const isSet = picked?.kind === "set"
  const refresh = () => {
    void refetch()
    void clusterQuery.refetch()
  }
  /** Album groups still waiting on a person, in the list's order. */
  const albumsWaiting = clusters.filter((c) => c.kind === "album" && c.toApprove > 0)
  /** The next album needing a look, wrapping to the first. */
  const nextAlbum = () => {
    if (!albumsWaiting.length) return toast("Every album is done")
    const at = picked ? albumsWaiting.findIndex((c) => clusterKey(c) === clusterKey(picked)) : -1
    setPicked(albumsWaiting[(at + 1) % albumsWaiting.length])
  }
  const fingerprints = useMutation({
    mutationFn: (ids: number[]) => api.acoustidSubmit({ ids }),
    onSuccess: () => toast.success("Sending fingerprints to AcoustID"),
    onError: (e) => toast.error(e.message),
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Albums"
        description="The tracks of one record, tagged together: the same album, album artist, year, label and cover on every track, each with its number on the release - and approved with one OK."
        actions={
          <div className="flex gap-1">
            <Button size="sm" variant={view === "groups" ? "default" : "outline"} onClick={() => setView("groups")} aria-pressed={view === "groups"}>
              Groups{clusters.length ? ` (${clusters.length})` : ""}
            </Button>
            <Button size="sm" variant={view === "to-approve" ? "default" : "outline"} onClick={() => setView("to-approve")} aria-pressed={view === "to-approve"}>
              To approve{data ? ` (${waiting})` : ""}
            </Button>
            <Button size="sm" variant={view === "all" ? "default" : "outline"} onClick={() => setView("all")} aria-pressed={view === "all"}>
              All{data ? ` (${data.length})` : ""}
            </Button>
          </div>
        }
      />
      {error && <QueryError error={error} onRetry={() => void refetch()} />}
      {view === "groups" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" render={<Link to="/libraries" />}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            Add folder
          </Button>
          <Button variant="outline" size="sm" onClick={() => void clusterQuery.refetch()}>
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} data-icon="inline-start" />
            Regroup
          </Button>
          <Button size="sm" onClick={nextAlbum}>
            <HugeiconsIcon icon={Album02Icon} strokeWidth={2} data-icon="inline-start" />
            Next album
          </Button>
          <Button variant="outline" size="sm" disabled={!isAlbum} onClick={() => setMbOpen(true)}>
            <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={2} data-icon="inline-start" />
            Add to MusicBrainz
          </Button>
          <Button variant="outline" size="sm" disabled={fingerprints.isPending || !(isAlbum || isSet)} onClick={() => fingerprints.mutate(picked!.trackIds)}>
            <HugeiconsIcon icon={FingerPrintIcon} strokeWidth={2} data-icon="inline-start" />
            Send fingerprints
          </Button>
          <span className="text-muted-foreground ml-auto text-xs">Nothing is saved until you press Save album.</span>
        </div>
      )}
      {view === "groups" && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-3">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search groups" aria-label="Search groups" />
            {clusterQuery.error && <QueryError error={clusterQuery.error} onRetry={() => void clusterQuery.refetch()} />}
            {clusterQuery.isLoading && <Skeleton className="h-48 w-full" />}
            {GROUP_ORDER.map((kind) => (
              <GroupSection key={kind} kind={kind} clusters={clusters} q={q} selectedKey={pickedKey} onPick={setPicked} />
            ))}
          </div>
          <div className="min-w-0">
            {isAlbum ? (
              <AlbumWorkspace key={clusterKey(picked)} target={{ ids: picked.trackIds }} onSaved={refresh} />
            ) : picked ? (
              <div className="bg-card space-y-2 rounded-2xl border p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{picked.tracks} tracks</Badge>
                  {picked.toApprove > 0 ? <Badge variant="secondary">{picked.toApprove} to approve</Badge> : <Badge variant="outline">done</Badge>}
                </div>
                <div className="break-words font-medium">{picked.kind === "unknown" ? "Not known yet" : picked.album || groupTitle(picked)}</div>
                {picked.artist && <div className="text-muted-foreground break-words text-sm">{picked.artist}</div>}
                <div className="text-muted-foreground truncate text-xs" title={picked.library}>
                  {picked.library}
                </div>
                {picked.kind === "unknown" ? (
                  <p className="text-muted-foreground text-sm">JARVIS will look these up one by one.</p>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    A set, clash or tape: kept as its own recording, never put on an album.
                  </p>
                )}
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={Album02Icon} strokeWidth={2} />
                  </EmptyMedia>
                  <EmptyTitle>Pick a group on the left</EmptyTitle>
                  <EmptyDescription>Every file of every library, grouped by what its own tags say.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </div>
      )}
      {view !== "groups" && isLoading && <Skeleton className="h-48 w-full" />}
      {view !== "groups" && data && !list.length && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Album02Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>{data.length ? "Every album is approved" : "No albums yet"}</EmptyTitle>
            <EmptyDescription>
              {data.length
                ? "Show all to open one again."
                : "A folder shows up here when most of its tracks are on one album. For any other tracks, select them in Tracks and choose \"Tag as one album\"."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {view !== "groups" && list.length > 0 && (
        <ul className="grid gap-2 lg:grid-cols-2">
          {list.map((a) => (
            <AlbumCard key={`${a.libraryId}:${a.folder}`} album={a} onOpen={() => setOpen(a)} />
          ))}
        </ul>
      )}
      {open && (
        <AlbumDialog
          open
          onOpenChange={(o) => {
            if (!o) {
              setOpen(null)
              void refetch()
            }
          }}
          target={{ libraryId: open.libraryId, folder: open.folder }}
        />
      )}
      {mbOpen && isAlbum && (
        <MusicBrainzDialog open onOpenChange={setMbOpen} selection={{ ids: picked.trackIds }} count={picked.tracks} onDone={refresh} />
      )}
    </div>
  )
}
