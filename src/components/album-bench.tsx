// written by the job
// The Albums bench: the owner's whole library on the left, the album clusters matched one
// at a time on the right, and one toolbar driving it all - the look of design/albums-mockup.html.

// The screen paints itself with the mockup's own CSS, not the app's Tailwind theme.
import "./album-bench.css"

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import type { KeyboardEvent, ReactNode, RefObject } from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import type { AlbumProposal, ClusterSummary, MbReadyAlbum } from "@shared/types"
import { AlbumWorkspace } from "@/components/album-workspace"
import { TagCompare, type AlbumFields } from "@/components/tag-compare"
import { MusicBrainzDialog } from "@/components/track-decision"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

/** Clusters are keyed by their library and what they're keyed by (see server/core/clusters.ts). */
const clusterKey = (c: ClusterSummary) => `${c.libraryId}:${c.key}`

/** The proposal's query key - the same one AlbumWorkspace reads and writes. */
const proposalKey = (ids: number[]) => ["album-proposal", JSON.stringify({ ids })]

const KIND_SUBTITLE: Record<ClusterSummary["kind"], string> = {
  album: "by album tags",
  set: "set · tape · clash",
  unknown: "no album in tags yet",
}

const KIND_TITLES: Record<ClusterSummary["kind"], string> = {
  album: "Albums",
  set: "Sets, clashes & tapes",
  unknown: "Not known yet",
}

/** What the mockup puts in the little square: a disc, a tape, or a note. */
const KIND_EMOJI: Record<ClusterSummary["kind"], string> = {
  album: "💿",
  set: "📼",
  unknown: "🎵",
}

/** "Artist – Album", or the album alone when there's no artist. */
function groupTitle(c: ClusterSummary): string {
  const text = [c.artist, c.album].filter(Boolean).join(" – ")
  return text || (c.kind === "unknown" ? "(not known yet)" : "(untitled)")
}

type Tone = "ok" | "wait" | "bad" | "grey"

/** A pill from the mockup: green when the album is whole, yellow while tracks are missing, red for what's left over. */
function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>
}

/** The release's year, kind and source, when the proposal carries them. */
function releaseNote(p: AlbumProposal | null): string | null {
  const rel = p?.release as unknown as { year?: number; kind?: string; source?: string } | null | undefined
  if (!rel) return null
  const bits = [rel.year ? String(rel.year) : null, rel.kind ?? null, rel.source ?? null].filter(Boolean)
  return bits.length ? bits.join(" · ") : null
}

/** Enter or Space picks a row, the way a button would. */
function pickKeys(e: KeyboardEvent, run: () => void) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault()
    run()
  }
}

/** Whether the album is whole: every one of your files is on the release, and every track of it has one of your files. */
function wholeRelease(p: AlbumProposal | null): boolean {
  if (!p?.release) return false
  const total = p.release.tracks.length
  const placed = p.matches.filter((m) => m.index !== null)
  return total > 0 && placed.length === p.tracks.length && new Set(placed.map((m) => m.index)).size === total
}

/** The number the release gives one of the selected files: "3", or "2-3" when it sits on the second disc. */
function releaseTrackNumber(proposal: AlbumProposal, trackId: number | null): string | undefined {
  if (trackId === null || !proposal.release) return undefined
  const index = proposal.matches.find((m) => m.trackId === trackId)?.index
  if (index === null || index === undefined) return undefined
  const rt = proposal.release.tracks[index]
  if (!rt) return undefined
  const onDisc = rt.disc && rt.disc > 1 ? `${rt.disc}-` : ""
  const at = typeof rt.number === "string" ? rt.number.trim() : ""
  return `${onDisc}${at}` || undefined
}

/** What the bench can tell TagCompare about the album the selected track sits on: the proposal's
 * fields, and the track number the release gives that one file. */
function selectedAlbumFields(proposal: AlbumProposal | null, trackId: number | null): AlbumFields | null {
  if (!proposal) return null
  const fields = proposal.fields
  return {
    title: fields?.title,
    albumArtist: fields?.albumArtist,
    year: fields?.year ? Number(fields.year) : undefined,
    label: fields?.label,
    trackNumber: releaseTrackNumber(proposal, trackId),
  }
}

/** What the pills say about one album's proposal: nothing looked up yet, searching, whole, or short. */
function AlbumPills({ proposal, searching }: { proposal: AlbumProposal | null; searching: boolean }) {
  if (searching) return <Pill tone="grey">searching…</Pill>
  if (!proposal) return <Pill tone="grey">waiting</Pill>
  if (!proposal.release) return <Pill tone="grey">not found yet</Pill>
  const total = proposal.release.tracks.length
  if (total === 0) return <Pill tone="grey">no tracklist yet</Pill>
  const placed = proposal.matches.filter((m) => m.index !== null)
  if (wholeRelease(proposal)) {
    return (
      <>
        <Pill tone="ok">✔ {total}/{total} · 100% sure</Pill>
        <Pill tone="ok">Ready — waiting for your Save</Pill>
      </>
    )
  }
  const missing = proposal.tracks.length - placed.length
  return (
    <>
      <Pill tone="wait">
        {placed.length} of {total} tracks
      </Pill>
      {missing > 0 && <Pill tone="bad">{missing} needs you</Pill>}
    </>
  )
}

/** One cluster on the left: what it is, in words, and how many files it holds. */
function ClusterRow({ cluster, selected, onPick }: { cluster: ClusterSummary; selected: boolean; onPick: () => void }) {
  return (
    <div
      className={cn("row", selected && "sel")}
      style={{ cursor: "pointer" }}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onPick}
      onKeyDown={(e) => pickKeys(e, onPick)}
    >
      <span className="ic">{KIND_EMOJI[cluster.kind]}</span>
      <div>
        <div className="t">{groupTitle(cluster)}</div>
        <div className="s">{KIND_SUBTITLE[cluster.kind]}</div>
      </div>
      <span className="n">{cluster.tracks}</span>
    </div>
  )
}

/** One kind of cluster: a small uppercase heading, a count, and its rows (the first 200, more on demand). */
function ClusterSection({
  kind,
  clusters,
  q,
  pickedKey,
  headingRef,
  onPick,
}: {
  kind: ClusterSummary["kind"]
  clusters: ClusterSummary[]
  q: string
  pickedKey: string | null
  onPick: (c: ClusterSummary) => void
  /** the "Sets, clashes & tapes" heading, so the tab can scroll down to it */
  headingRef?: RefObject<HTMLDivElement | null>
}) {
  const [limit, setLimit] = useState(200)
  const needle = q.trim().toLowerCase()
  const rows = clusters.filter((c) => c.kind === kind && (!needle || groupTitle(c).toLowerCase().includes(needle)))
  const shown = rows.slice(0, limit)
  return (
    <>
      <div className="h" ref={headingRef}>
        {KIND_TITLES[kind]} · {rows.length}
      </div>
      {rows.length === 0 ? (
        <div className="s" style={{ padding: "6px 12px" }}>
          Nothing here.
        </div>
      ) : (
        shown.map((c) => (
          <ClusterRow key={clusterKey(c)} cluster={c} selected={pickedKey === clusterKey(c)} onPick={() => onPick(c)} />
        ))
      )}
      {rows.length > shown.length && (
        <div style={{ padding: 6 }}>
          <button type="button" className="btn" onClick={() => setLimit((n) => n + 200)}>
            Show more ({rows.length - shown.length} left)
          </button>
        </div>
      )}
    </>
  )
}

/** The albums saved that MusicBrainz has never heard of: one tap opens its release editor. */
function MbReadySection({ albums, onPick }: { albums: MbReadyAlbum[]; onPick: (a: MbReadyAlbum) => void }) {
  if (!albums.length) return null
  return (
    <>
      <div className="h">Ready to add to MusicBrainz · {albums.length}</div>
      {albums.map((a) => (
        <div
          key={a.trackIds.join("-")}
          className="row"
          style={{ cursor: "pointer" }}
          role="button"
          tabIndex={0}
          onClick={() => onPick(a)}
          onKeyDown={(e) => pickKeys(e, () => onPick(a))}
        >
          <span className="ic">🎼</span>
          <div>
            <div className="t">{[a.albumArtist, a.title].filter(Boolean).join(" – ") || a.title}</div>
            <div className="s">
              {a.tracks} track{a.tracks === 1 ? "" : "s"} · {a.source === "discogs" ? "on Discogs only" : "not on any database"}
            </div>
          </div>
        </div>
      ))}
    </>
  )
}

/** One album cluster on the right: its cover, what its proposal says, and the workspace when it's selected. */
function AlbumRow({
  cluster,
  proposal,
  searching,
  selected,
  onSelect,
  panelRef,
  children,
}: {
  cluster: ClusterSummary
  proposal: AlbumProposal | null
  searching: boolean
  selected: boolean
  onSelect: () => void
  /** the selected row is where the toolbar's "Save selected album" scrolls to, to focus its Save button */
  panelRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  return (
    <>
      <div
        className={cn("alb", selected && "sel")}
        style={{ cursor: "pointer" }}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={onSelect}
        onKeyDown={(e) => pickKeys(e, onSelect)}
      >
        <div className="cov">
          {proposal?.artwork[0] && (
            <img
              src={api.albumCoverUrl(proposal.artwork[0])}
              alt=""
              loading="lazy"
              style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 4 }}
            />
          )}
        </div>
        <div>
          <div className="t">
            {groupTitle(cluster)} <AlbumPills proposal={proposal} searching={searching} />
          </div>
          <div className="s">{releaseNote(proposal) ?? (proposal ? KIND_SUBTITLE[cluster.kind] : "not looked up yet")}</div>
        </div>
        {wholeRelease(proposal) && (
          <div className="right">
            <span className="pill ok">Ready — waiting for your Save</span>
          </div>
        )}
      </div>
      {selected && (
        <div ref={panelRef}>{children}</div>
      )}
    </>
  )
}

/** Albums: the whole library on the left, the albums matched one at a time on the right. */
export function AlbumBench() {
  const qc = useQueryClient()
  const clusterQuery = useQuery({ queryKey: ["clusters"], queryFn: api.clusters })
  const clusters = clusterQuery.data ?? []
  const albumClusters = clusters.filter((c) => c.kind === "album")
  const [q, setQ] = useState("")
  /** how many album rows the right pane draws; "Show more" adds 200 */
  const [albumLimit, setAlbumLimit] = useState(200)
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const capped = albumClusters.slice(0, albumLimit)
  /** the picked album is always drawn, added after the capped rows when it's beyond them */
  const pickedBeyond = pickedKey && !capped.some((c) => clusterKey(c) === pickedKey) ? albumClusters.find((c) => clusterKey(c) === pickedKey) : undefined
  const shownAlbums = pickedBeyond ? [...capped, pickedBeyond] : capped
  /** the track in the album being compared; cleared whenever another album is picked */
  const [trackId, setTrackId] = useState<number | null>(null)
  const [running, setRunning] = useState(false)
  const [searching, setSearching] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [mbOpen, setMbOpen] = useState(false)
  /** an album saved that MusicBrainz has never heard of, whose release editor is open */
  const [mbReadyAlbum, setMbReadyAlbum] = useState<MbReadyAlbum | null>(null)
  const mbReadyQuery = useQuery({ queryKey: ["albums", "mb-ready"], queryFn: api.mbReady })
  const stopping = useRef(false)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const setsRef = useRef<HTMLDivElement | null>(null)
  /** the "Singles & Sets" tab drops the owner down the left pane to the sets */
  const goSets = () => setsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  const picked = clusters.find((c) => clusterKey(c) === pickedKey) ?? null
  const pickedAlbum = picked?.kind === "album" ? picked : null
  const isSet = picked?.kind === "set"
  /** Every album cluster's proposal, read from the cache: the bench never fetches one on its own. */
  const proposals = useQueries({
    queries: shownAlbums.map((c) => ({
      queryKey: proposalKey(c.trackIds),
      queryFn: () => api.albumPropose({ ids: c.trackIds }, {}),
      staleTime: 60_000,
      enabled: false,
    })),
  })
  const rows = shownAlbums.map((c, i) => ({ cluster: c, proposal: proposals[i]?.data ?? null, searching: searching === clusterKey(c) }))
  const pickedRow = rows.find((r) => clusterKey(r.cluster) === pickedKey) ?? null
  const ready = pickedRow ? wholeRelease(pickedRow.proposal) : false
  /** what TagCompare falls back on for the selected track: the album it sits on */
  const album = selectedAlbumFields(pickedRow?.proposal ?? null, trackId)
  const fingerprints = useMutation({
    mutationFn: (ids: number[]) => api.acoustidSubmit({ ids }),
    onSuccess: () => toast.success("Sending fingerprints to AcoustID"),
    onError: (e) => toast.error(e.message),
  })
  const refresh = () => {
    void clusterQuery.refetch()
  }
  /** Look the albums up one at a time, in order; pressing it again stops after the one in flight. */
  const lookUpAlbums = async () => {
    if (running) {
      stopping.current = true
      return
    }
    const todo = albumClusters.filter((c) => c.toApprove > 0)
    if (!todo.length) {
      setStatus("Every album is looked up")
      return
    }
    stopping.current = false
    setRunning(true)
    let done = 0
    for (let i = 0; i < todo.length; i++) {
      if (stopping.current) break
      const c = todo[i]
      setSearching(clusterKey(c))
      setStatus(`Searching album ${i + 1} of ${todo.length} · you can save ready albums any time`)
      try {
        await qc.fetchQuery({
          queryKey: proposalKey(c.trackIds),
          queryFn: () => api.albumPropose({ ids: c.trackIds }, {}),
          staleTime: 60_000,
        })
        done++
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not look that album up")
      }
    }
    setSearching(null)
    setRunning(false)
    setStatus(stopping.current ? `Stopped after ${done} album${done === 1 ? "" : "s"}` : `Looked up ${done} album${done === 1 ? "" : "s"}`)
    stopping.current = false
    void clusterQuery.refetch()
  }
  /** The owner presses Save album in the workspace; the toolbar only takes them there and focuses it. */
  const goSave = () => {
    const panel = panelRef.current
    if (!panel) return
    panel.scrollIntoView({ behavior: "smooth", block: "center" })
    const save = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Save album")
    if (save instanceof HTMLButtonElement) save.focus()
  }

  return (
    <div className="bench" style={{ position: "fixed", inset: 0, zIndex: 40, overflow: "auto" }}>
      <div className="top">
        <div className="logo">
          dub<b>plate</b>
        </div>
        <div className="tabs">
          <a className="on">Albums</a>
          <a onClick={goSets}>Singles &amp; Sets</a>
          <Link to="/tracks">Tracks</Link>
          <Link to="/review">Review</Link>
          <Link to="/organise">Organise</Link>
          <Link to="/settings">Settings</Link>
        </div>
        <Link to="/dashboard" style={{ marginLeft: "auto", fontSize: 12 }}>
          Classic Dubplate
        </Link>
      </div>
      <div className="tool">
        <Link className="btn" to="/libraries">
          ＋ Add folder
        </Link>
        <button type="button" className="btn" onClick={() => void clusterQuery.refetch()}>
          ⧉ Cluster
        </button>
        <button type="button" className="btn y" onClick={() => void lookUpAlbums()}>
          {running ? "🔎 Stop" : "🔎 Look up albums"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!pickedAlbum && !isSet}
          onClick={() => picked && fingerprints.mutate(picked.trackIds)}
        >
          〰 Send fingerprints
        </button>
        <button type="button" className="btn" disabled={!pickedAlbum} onClick={() => setMbOpen(true)}>
          🎼 Add to MusicBrainz
        </button>
        <span className="sp" />
        <span className="note">
          {running ? status ?? "Searching albums…" : `${albumClusters.length} albums · nothing is saved until you press Save`}
        </span>
        <button type="button" className="btn g" disabled={!ready} onClick={goSave}>
          💾 Save selected album
        </button>
      </div>
      {clusterQuery.error && (
        <div className="bad" style={{ padding: "6px 12px" }}>
          {clusterQuery.error.message}
        </div>
      )}
      <div className="main">
        <div className="pane">
          <div className="h">Your files · clusters</div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search clusters"
            aria-label="Search clusters"
            style={{ width: "100%", background: "#1b1511", border: "1px solid #2a211b", color: "inherit", padding: "6px 10px" }}
          />
          {clusterQuery.isLoading && (
            <div className="s" style={{ padding: "6px 12px" }}>
              Reading the library…
            </div>
          )}
          {(["album", "set", "unknown"] as const).map((kind) => (
            <ClusterSection
              key={kind}
              kind={kind}
              clusters={clusters}
              q={q}
              pickedKey={pickedKey}
              headingRef={kind === "set" ? setsRef : undefined}
              onPick={(c) => {
                setPickedKey(clusterKey(c))
                setTrackId(null)
              }}
            />
          ))}
          <MbReadySection albums={mbReadyQuery.data ?? []} onPick={(a) => setMbReadyAlbum(a)} />
        </div>
        <div className="pane" style={{ borderRight: 0 }}>
          <div className="h">Albums · matched one at a time</div>
          {albumClusters.length === 0 ? (
            <div className="s" style={{ padding: "6px 12px" }}>
              No album clusters yet - a folder shows up here when most of its tracks are on one album.
            </div>
          ) : (
            rows.map((r) => (
              <AlbumRow
                key={clusterKey(r.cluster)}
                cluster={r.cluster}
                proposal={r.proposal}
                searching={r.searching}
                selected={pickedKey === clusterKey(r.cluster)}
                onSelect={() => {
                  setPickedKey(clusterKey(r.cluster))
                  setTrackId(null)
                }}
                panelRef={panelRef}
              >
                <AlbumWorkspace key={clusterKey(r.cluster)} target={{ ids: r.cluster.trackIds }} onSaved={refresh} onSelectTrack={setTrackId} compact />
              </AlbumRow>
            ))
          )}
          {albumClusters.length > capped.length && (
            <div style={{ padding: 6 }}>
              <button type="button" className="btn" onClick={() => setAlbumLimit((n) => n + 200)}>
                Show more ({albumClusters.length - capped.length} left)
              </button>
            </div>
          )}
        </div>
      </div>
      <TagCompare trackId={trackId} album={album} albumArtwork={pickedRow?.proposal?.artwork[0] ?? null} />
      {mbOpen && pickedAlbum && (
        <MusicBrainzDialog
          open
          onOpenChange={setMbOpen}
          selection={{ ids: pickedAlbum.trackIds }}
          count={pickedAlbum.tracks}
          onDone={refresh}
        />
      )}
      {mbReadyAlbum && (
        <MusicBrainzDialog
          open
          onOpenChange={(o) => !o && setMbReadyAlbum(null)}
          selection={{ ids: mbReadyAlbum.trackIds }}
          count={mbReadyAlbum.tracks}
          onDone={() => void mbReadyQuery.refetch()}
        />
      )}
    </div>
  )
}
