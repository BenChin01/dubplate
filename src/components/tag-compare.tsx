// The Albums bench's bottom panel: one track as its file says it now, and as it will become once
// Dubplate cuts it - the table, the two cover boxes and the JARVIS line of design/albums-mockup.html.

import { useQuery } from "@tanstack/react-query"
import type { Track } from "@shared/types"
import { api } from "@/lib/api"

/** What the album a track sits on says about it - the fallback for a track that has nothing of its own. */
export type AlbumFields = { title?: string; albumArtist?: string; year?: number; label?: string; trackNumber?: string }

const DASH = "—"

/** Nothing there means a long dash, so the table keeps its shape. */
function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return DASH
  return String(value)
}

/** The values joined with " · ", or the dash when there's nothing to say. */
function join(...bits: unknown[]): string {
  const keep = bits.map((b) => shown(b)).filter((b) => b !== DASH)
  return keep.length ? keep.join(" · ") : DASH
}

/** "a, b" for a list of names, or the dash when it's empty. */
function list(values: string[] | undefined): string {
  return values && values.length ? values.join(", ") : DASH
}

/** What listening to the file said about its quality, in one line - only ever what was measured. */
function qualityText(t: Track): string {
  const q = t.analysis?.quality
  if (!q || q.verdict === "unknown") return DASH
  if (q.verdict === "suspect") return `suspect: ${q.likely || "a lower-quality file"}`
  return join("real", t.codec, t.bitrate ? `${Math.round(t.bitrate / 1000)} kbps` : null)
}

/** The name in the heading: what the track will be, else what its file says, else the filename. */
function headline(t: Track): string {
  return (t.final ?? t.decision)?.title || t.tags.title || t.filename
}

/** One line of the compare table: the field, what the file says, and what it will become. */
function Row({ field, now, next }: { field: string; now: string; next: string }) {
  return (
    <tr>
      <td>{field}</td>
      <td>{now}</td>
      <td className="new">{next}</td>
    </tr>
  )
}

/** One of the two picture boxes; empty when there is no picture to show. */
function Cover({ src, label }: { src: string | null; label: string }) {
  return (
    <div className="art">
      <div className={src ? "cov" : "cov empty"}>{src && <img src={src} alt="" loading="lazy" />}</div>
      <div className="s">{src ? label : `${label}: none`}</div>
    </div>
  )
}

/** The track the owner picked in the album: its tags as they are, and as they will become. */
export function TagCompare({ trackId, album, albumArtwork }: { trackId: number | null; album?: AlbumFields | null; albumArtwork?: string | null }) {
  const trackQuery = useQuery({ queryKey: ["track", trackId], queryFn: () => api.track(trackId!), enabled: trackId !== null })
  const t = trackQuery.data ?? null
  const next = t ? (t.final ?? t.decision) : null

  const currentCover = t && t.art ? api.artUrlFor(t.id, "current", t.art.hash, 300) : null
  const newCover = albumArtwork ? api.albumCoverUrl(albumArtwork) : t && t.artFound ? api.artUrlFor(t.id, "found", t.artFound.hash, 300) : null

  // Only what the record already says: never a claim Dubplate hasn't made.
  const jarvis: string[] = []
  if (t && t.confidence !== null && t.confidence !== undefined) jarvis.push(`${Math.round(t.confidence)}% confidence`)
  if (t?.decision?.versionCheck?.durationMatch) jarvis.push("exact version ✓")

  // Only where a track has nothing of its own does the album's word stand in.
  const albumTitle = album?.title || null
  const albumArtist = album?.albumArtist || null
  const nextArtists = next && next.artists && next.artists.length ? list(next.artists) : albumArtist
  const nextYear = next?.year ?? album?.year
  const nextLabel = next?.label ?? album?.label
  const nextTrack = album?.trackNumber ?? t?.tags.track

  return (
    <div className="bottom">
      <div>
        {t ? (
          <>
            <div className="h">
              Selected: {headline(t)} — original vs new
            </div>
            <table>
              <tbody>
                <tr>
                  <th>Tag</th>
                  <th>Your file now</th>
                  <th>Will become</th>
                </tr>
                <Row
                  field="Title"
                  now={shown(t.original?.tags.title ?? t.tags.title ?? t.filename)}
                  next={next ? join(next.title, next.version ? `(${next.version})` : null) : DASH}
                />
                <Row field="Artist / Album" now={join(t.tags.artist ?? list(t.tags.artists), t.tags.album)} next={next || album ? join(nextArtists, next?.album ?? albumTitle) : DASH} />
                <Row field="Genre" now={list(t.tags.genre)} next={next ? shown(next.genre) : DASH} />
                <Row field="Year · Label · Track" now={join(t.tags.year, t.tags.label, t.tags.track)} next={next || album ? join(nextYear, nextLabel, nextTrack) : DASH} />
                <Row field="BPM · Key · Quality" now={join(t.tags.bpm, t.tags.key)} next={join(t.bpm ?? t.tags.bpm, t.key ?? t.tags.key, qualityText(t))} />
                <Row field="Folder" now={t.relDir ? `/${t.relDir}/` : "/"} next={shown(t.proposedName) === DASH ? "(stays where it is)" : shown(t.proposedName)} />
              </tbody>
            </table>
            {jarvis.length > 0 && <div className="jv">🧠 JARVIS: {jarvis.join(" · ")}</div>}
          </>
        ) : (
          <div className="s" style={{ padding: "10px 12px" }}>
            {trackId === null ? "Pick a track in the album to compare its tags" : trackQuery.error ? trackQuery.error.message : "Reading the track…"}
          </div>
        )}
      </div>
      <div className="arts">
        <Cover src={currentCover} label="Cover now" />
        <Cover src={newCover} label="New" />
      </div>
    </div>
  )
}
