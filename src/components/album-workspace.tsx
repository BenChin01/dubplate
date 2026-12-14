import { HugeiconsIcon } from "@hugeicons/react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import type { AlbumProposal } from "@shared/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/api"
import { toastUndoable } from "@/lib/undo"
import { cn } from "@/lib/utils"

type Fields = AlbumProposal["fields"]

const VERSION_RE = /remix|vip|dub|edit|refix|bootleg/i

function clock(seconds?: number | null): string | null {
  if (seconds === null || seconds === undefined) return null
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

/**
 * One album, inline: the release's tracklist, the files that are on it, and the
 * files that stay where they are. Save approves the album, then writes the tags.
 */
export function AlbumWorkspace({ target, onSaved }: { target: { ids: number[] }; onSaved?: () => void }) {
  const qc = useQueryClient()
  const [edits, setEdits] = useState<Partial<Fields>>({})
  const [picks] = useState<Record<number, number | null>>({})
  const [writing, setWriting] = useState(false)
  const key = JSON.stringify(target)
  const { data: p, isFetching, error } = useQuery({
    queryKey: ["album-proposal", key],
    queryFn: () => api.albumPropose(target, {}),
    staleTime: 60_000,
  })
  const release = p?.release ?? null
  const fields: Fields = { ...(p?.fields ?? { title: "" }), ...edits }
  const matchOf = (id: number) => (id in picks ? picks[id] : (p?.matches.find((m) => m.trackId === id)?.index ?? null))
  const artwork = p?.artwork[0] ?? null
  const placed = p ? p.tracks.filter((t) => matchOf(t.id) !== null).length : 0
  const unplaced = p ? p.tracks.filter((t) => matchOf(t.id) === null) : []
  /** the files that get the album: when a release is known, unplaced files never do */
  const placedIds = p ? (release ? p.tracks.filter((t) => matchOf(t.id) !== null).map((t) => t.id) : p.tracks.map((t) => t.id)) : []
  const nothingPlaced = !!release && placedIds.length === 0
  /** every release track has one of your files, and none of them sits elsewhere */
  const places = new Set(p?.tracks.map((t) => matchOf(t.id)).filter((i): i is number => i !== null))
  const complete = !!release && release.tracks.length > 0 && places.size === release.tracks.length
  const setField = (k: keyof Fields, v: string) => setEdits((e) => ({ ...e, [k]: k === "year" ? (v ? Number(v) || undefined : undefined) : v }))

  const apply = useMutation({
    mutationFn: (approve: boolean) =>
      api.albumApply({
        trackIds: placedIds,
        release: p!.release ? `${p!.release.source}:${p!.release.id}` : null,
        fields: { ...fields, year: fields.year ? Number(fields.year) : undefined },
        matches: placedIds.map((id) => ({ trackId: id, index: matchOf(id) })),
        artworkUrl: artwork,
        replaceArt: false,
        approve,
      }),
    onSuccess: (r, approve) => {
      toastUndoable(qc, approve ? `Approved "${fields.title}": ${r.approved} track${r.approved === 1 ? "" : "s"}` : `Kept "${fields.title}" together`, r.undoId, {
        description: [
          r.skipped && `${r.skipped} without an artist or title left for you`,
          r.recut && `${r.recut} cut track${r.recut === 1 ? "" : "s"} back in Cut & Tag to be tagged again`,
          approve && !r.skipped && "Ready to cut",
        ]
          .filter(Boolean)
          .join(" · "),
      })
      void qc.invalidateQueries()
      if (!approve) return
      setWriting(true)
      void api
        .execute({ ids: placedIds }, false)
        .then(() => onSaved?.())
        .catch((e: unknown) => {
          toast.error(e instanceof Error ? e.message : "Could not write the tags")
        })
        .finally(() => setWriting(false))
    },
    onError: (e) => toast.error(e.message),
  })

  const busy = apply.isPending || writing

  return (
    <section className={cn("bg-card space-y-4 rounded-2xl border p-3", isFetching && "opacity-60")}>
      {error && <p className="text-rasta-red text-sm">{error.message}</p>}
      {!p && !error && <Skeleton className="h-72 w-full" />}
      {p && (
        <>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="bg-muted size-24 shrink-0 overflow-hidden rounded-xl border">
              {artwork ? <img src={api.albumCoverUrl(artwork)} alt={`Cover of ${fields.title}`} className="size-full object-cover" /> : null}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="truncate text-xl font-medium">{fields.title || "(untitled)"}</div>
              {fields.albumArtist && <div className="text-muted-foreground truncate text-sm">{fields.albumArtist}</div>}
              {release && (
                <div className="text-muted-foreground truncate text-xs">
                  {[release.year ? String(release.year) : null, release.label || null, release.catno || null].filter(Boolean).join(" · ")}
                  {(release.year || release.label || release.catno) ? " · " : ""}
                  <a className="underline underline-offset-2" href={release.url} target="_blank" rel="noreferrer noopener">
                    {release.source === "musicbrainz" ? "MusicBrainz" : "Discogs"}
                  </a>
                </div>
              )}
              {release && (
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary">
                    {placed} of {release.tracks.length} tracks
                  </Badge>
                  {complete && (
                    <Badge variant="outline" className="border-green-600/50 text-green-600 dark:text-green-400">
                      Complete
                    </Badge>
                  )}
                </div>
              )}
            </div>
          </div>

          {release ? (
            <div className="space-y-1.5">
              {release.tracks.map((rt, i) => {
                const matched = p.tracks.filter((t) => matchOf(t.id) === i)
                const has = matched.length > 0
                return (
                  <div key={i} className={cn("flex items-start gap-2 rounded-xl border p-2 text-sm", !has && "opacity-50")}>
                    <span className="text-muted-foreground w-12 shrink-0 font-mono text-xs">{rt.disc > 1 ? `${rt.disc}-${rt.number}` : rt.number}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {has && <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-4 shrink-0 text-green-500" />}
                        <span className="truncate">{rt.title || "–"}</span>
                        {rt.length !== undefined && <span className="text-muted-foreground shrink-0 text-xs">{clock(rt.length)}</span>}
                      </div>
                      {has && <div className="text-muted-foreground truncate text-xs">{matched[0].filename}</div>}
                      {!has && <div className="text-muted-foreground text-xs">you don't have this one</div>}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">No release found yet - JARVIS will search for it.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-muted-foreground text-xs">Album</span>
                  <Input value={fields.title} onChange={(e) => setField("title", e.target.value)} aria-label="Album" />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground text-xs">Album artist</span>
                  <Input value={fields.albumArtist ?? ""} onChange={(e) => setField("albumArtist", e.target.value)} aria-label="Album artist" />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground text-xs">Year</span>
                  <Input value={fields.year ?? ""} inputMode="numeric" onChange={(e) => setField("year", e.target.value)} aria-label="Year" />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground text-xs">Label</span>
                  <Input value={fields.label ?? ""} onChange={(e) => setField("label", e.target.value)} aria-label="Label" />
                </label>
              </div>
              <ul className="space-y-1">
                {p.tracks.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate" title={t.filename}>
                      {t.filename}
                    </span>
                    {VERSION_RE.test(t.title) && <Badge variant="outline">version</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {release && unplaced.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-muted-foreground text-xs">Not on this album</div>
              <ul className="space-y-1">
                {unplaced.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate" title={t.filename}>
                      {t.filename}
                    </span>
                    {VERSION_RE.test(t.title) && <Badge variant="outline">version</Badge>}
                    <span className="text-muted-foreground truncate text-xs">stays where it is - never put on this album</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => apply.mutate(false)} disabled={busy || !fields.title.trim() || nothingPlaced}>
              Keep together
            </Button>
            <Button onClick={() => apply.mutate(true)} disabled={busy || !fields.title.trim() || nothingPlaced}>
              Save album
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
