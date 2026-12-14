import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import type { AlbumProposal, PlanItem, Track } from "@shared/types"
import { Badge } from "@/components/ui/badge"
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

/** What the format column calls the file: "FLAC", "MP3 320", "MP3 192"… */
function formatName(t: Track): string {
  const codec = t.codec?.toLowerCase() ?? ""
  const ext = t.ext.toLowerCase()
  if (codec === "flac" || ext === "flac") return "FLAC"
  if (codec === "mp3" || ext === "mp3") return (t.bitrate ?? 0) >= 300000 ? "MP3 320" : `MP3 ${Math.round((t.bitrate ?? 0) / 1000)}`
  return (codec || ext).toUpperCase()
}

/** A planned value as text: lists joined with ", ", nothing as a long dash. */
function textOf(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.map((v) => String(v)).join(", ") : "—"
  if (value === null || value === undefined || value === "") return "—"
  return String(value)
}

/** A file's home as the plan writes it: "folder/name", or just the name at a library's top level. */
function where(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

/** The quality bar's width, whether it goes red, and the "format · BPM" note beside it. */
function qualityOf(t: Track | undefined): { pct: number; note: string; red: boolean } {
  if (!t) return { pct: 0, note: "", red: false }
  const q = t.analysis?.quality ?? null
  const suspect = q?.verdict === "suspect"
  const lossless = [t.codec, t.ext].some((v) => !!v && /^(flac|wav|alac)$/i.test(v))
  const fmt = formatName(t)
  const bpm = t.analysis?.bpm ?? t.bpm
  if (suspect) return { pct: 30, note: `${fmt} ✗${q?.likely ? ` really ${q.likely}` : ""}`, red: true }
  const pct = lossless ? (q?.verdict === "ok" ? 100 : 85) : (t.bitrate ?? 0) >= 300000 ? 85 : 60
  return { pct, note: `${fmt} ✓${bpm ? ` · ${Math.round(bpm)} BPM` : ""}`, red: false }
}

/**
 * One album, inline: the release's tracklist, the files that are on it, and the
 * files that stay where they are. Save approves the album, then writes the tags.
 */
export function AlbumWorkspace({ target, onSaved, onSelectTrack, compact }: { target: { ids: number[] }; onSaved?: () => void; onSelectTrack?: (trackId: number) => void; compact?: boolean }) {
  const qc = useQueryClient()
  const [edits, setEdits] = useState<Partial<Fields>>({})
  const [picks] = useState<Record<number, number | null>>({})
  const [writing, setWriting] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  /** what Dubplate would write, once approved: nothing touches a file until the owner has seen it */
  const [plan, setPlan] = useState<PlanItem[] | null>(null)
  const key = JSON.stringify(target)
  // A different album: last album's plan is not this album's.
  useEffect(() => setPlan(null), [key])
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
  /** the album's "2004 · XL Recordings · BLP12345" line, or the album artist when no release is known */
  const line = release ? [release.year ? String(release.year) : null, release.label || null, release.catno || null].filter(Boolean).join(" · ") : fields.albumArtist || ""

  /** every placed file in full; ["track", id] is the key the rest of the app caches them under */
  const fetched = useQueries({
    queries: placedIds.map((id) => ({ queryKey: ["track", id], queryFn: () => api.track(id), staleTime: 60_000 })),
  })
  const full = new Map<number, Track>()
  placedIds.forEach((id, i) => {
    const t = fetched[i]?.data
    if (t) full.set(id, t)
  })
  /** a row that has a file: clicking it marks it "sel" and tells whoever opened the album */
  const clickRow = (id: number | null | undefined) => {
    if (id === null || id === undefined) return
    setSelected(id)
    onSelectTrack?.(id)
  }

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
      for (const queryKey of [["clusters"], ["albums"], ["track"], ["album-proposal", key]]) void qc.invalidateQueries({ queryKey })
      if (!approve) return
      // Only the approval happened. Read the plan next and show it: writing is the owner's call.
      setWriting(true)
      void api
        .plan({ ids: placedIds })
        .then(setPlan)
        .catch((e: unknown) => {
          toast.error(e instanceof Error ? e.message : "Could not read the plan")
        })
        .finally(() => setWriting(false))
    },
    onError: (e) => toast.error(e.message),
  })

  /** Write exactly what the plan says, and only the files Dubplate isn't holding back. */
  const write = useMutation({
    // The plan on screen goes along, so the server writes that - and nothing it has since changed.
    mutationFn: (shown: PlanItem[]) => {
      const runnable = shown.filter((i) => !i.blocked)
      return api.execute({ ids: runnable.map((i) => i.trackId) }, false, runnable)
    },
    onSuccess: () => {
      toast.success("Written to the files")
      setPlan(null)
      onSaved?.()
    },
    onError: async (e) => {
      if (!/changed/i.test(e.message)) return toast.error(e.message)
      // What would be written has moved on: put the owner in front of the new list rather than write anything.
      try {
        setPlan(await api.plan({ ids: placedIds }))
      } catch {
        // The new plan couldn't be read; leave what's on screen for them to look at again.
      }
      toast.error("It changed since you looked - here is the new list. Check it and press Write again.")
    },
  })

  const busy = apply.isPending || writing || write.isPending

  return (
    <section className={cn(isFetching && "opacity-60")}>
      {error && <p className="text-rasta-red text-sm">{error.message}</p>}
      {!p && !error && <Skeleton className="h-72 w-full" />}
      {p && (
        <>
          {!compact && (
            <div className="alb sel">
              <div className="cov">{artwork ? <img src={api.albumCoverUrl(artwork)} alt={`Cover of ${fields.title}`} /> : null}</div>
              <div className="min-w-0 flex-1">
                <div className="t">
                  {fields.title || "(untitled)"}
                  {release && <span className="pill wait">{placed} of {release.tracks.length} tracks</span>}
                  {release && complete && <span className="pill ok">Complete</span>}
                </div>
                <div className="s">
                  {line ? `${line} · ` : ""}
                  {release && (
                    <a href={release.url} target="_blank" rel="noreferrer noopener">
                      {release.source === "musicbrainz" ? "MusicBrainz" : "Discogs"}
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {release ? (
            <div>
              {release.tracks.map((rt, i) => {
                const matched = p.tracks.filter((t) => matchOf(t.id) === i)
                const has = matched.length > 0
                const q = qualityOf(has ? full.get(matched[0].id) : undefined)
                const title = rt.title || "–"
                const id = has ? matched[0].id : null
                return (
                  <div key={i} className={cn("tr", !has && "miss", has && selected === id && "sel")} data-track={id ?? undefined} onClick={has ? () => clickRow(id) : undefined}>
                    <span>{has ? "✔" : "♪"}</span>
                    <span>{rt.disc > 1 ? `${rt.disc}-${rt.number}` : rt.number}</span>
                    <span>{has ? title : `${title} — not in your files`}</span>
                    <span>{clock(rt.length) ?? ""}</span>
                    <span>{q.pct ? <div className="bar" style={{ width: `${q.pct}%`, background: q.red ? "#d62f2f" : undefined }} /> : null}</span>
                    <span className="s">{q.note}</span>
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

          {plan && (
            <div className="plan">
              <div className="h">Exactly what will be written</div>
              {plan.length === 0 && <p className="s py-1">Nothing to write.</p>}
              {plan.map((item) => (
                <div key={item.trackId} className={cn("s py-1", item.blocked && "bad")}>
                  <div>{item.fromName}</div>
                  {item.rename && (
                    <div>
                      📁 {where(item.fromDir, item.fromName)} → {where(item.toDir, item.toName)}
                    </div>
                  )}
                  {item.tagChanges.map((c, i) => (
                    <div key={`${String(c.field)}-${i}`}>
                      {c.field}: {textOf(c.before)} → {textOf(c.after)}
                    </div>
                  ))}
                  {item.art && !item.art.waiting && <div>cover: new picture</div>}
                  {item.blocked && <div>{[...item.issues, "won't be written"].join(" · ")}</div>}
                </div>
              ))}
              <div className="ws-actions">
                <button className="btn" onClick={() => setPlan(null)}>
                  Not now
                </button>
                <button className="btn g" onClick={() => write.mutate(plan)} disabled={busy}>
                  ✍ Write these changes
                </button>
              </div>
            </div>
          )}

          {release && unplaced.length > 0 && (
            <div>
              <div className="h">Not on this album</div>
              {unplaced.map((t) => (
                <div key={t.id} className={cn("tr", selected === t.id && "sel")} data-track={t.id} onClick={() => clickRow(t.id)}>
                  <span>⚠</span>
                  <span />
                  <span title={t.filename}>
                    {t.title || "–"}
                    {VERSION_RE.test(t.title) && <span className="pill bad">your file is a version/remix</span>}
                  </span>
                  <span />
                  <span />
                  <span className="s">stays a single — not on this album</span>
                </div>
              ))}
            </div>
          )}

          <div className="ws-actions">
            <button className="btn" onClick={() => apply.mutate(false)} disabled={busy || !fields.title.trim() || nothingPlaced}>
              Keep together
            </button>
            <button className="btn g" onClick={() => apply.mutate(true)} disabled={busy || !fields.title.trim() || nothingPlaced}>
              💾 Save album
            </button>
          </div>
        </>
      )}
    </section>
  )
}
