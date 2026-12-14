// Clusters: the groups a library's files make from their own tags, before anything
// is looked up online (the grouping itself lives in server/core/clusters.ts - a
// folder isn't an album). Here each library is asked what its files cluster into,
// and how many of each group's tracks are still to approve, cut or left as-is.

import type { ClusterSummary, TrackStatus } from "../shared/types"
import { clusterTracks, type ClusterInput } from "./core/clusters"
import { getDb, parseJson, type Db } from "./db"
import { listLibraries } from "./repo"

/** What a file says about itself; nothing else is read. */
type Row = { id: number; library_id: number; rel_dir: string; filename: string; duration: number | null; status: TrackStatus; tags_json: string | null }

/**
 * The tracks change rarely and this list is asked for on every view, so the last
 * answer is kept against the database it came from and a cheap fingerprint of the
 * rows behind it: how many there are, the newest id, when one last changed, and
 * how much tag text there is (updated_at only has second resolution, so it can't
 * be the whole story). The files are read again only when that differs.
 */
let cache: { on: Db; fingerprint: string; out: ClusterSummary[] } | null = null

function fingerprint(db: Db): string {
  const r = db
    .prepare(`SELECT count(*) AS n, max(id) AS m, max(updated_at) AS u, coalesce(sum(length(tags_json)), 0) AS t FROM tracks WHERE missing = 0 AND aside_json IS NULL`)
    .get() as { n: number; m: number | null; u: string | null; t: number }
  return `${r.n}:${r.m ?? 0}:${r.u ?? ""}:${r.t}`
}

export function listClusters(): ClusterSummary[] {
  const db = getDb()
  const fp = fingerprint(db)
  if (cache && cache.on === db && cache.fingerprint === fp) return cache.out
  const rows = db
    .prepare(`SELECT id, library_id, rel_dir, filename, duration, status, tags_json FROM tracks WHERE missing = 0 AND aside_json IS NULL`)
    .all() as Row[]
  const libraries = new Map(listLibraries().map((l) => [l.id, l.name]))
  const inputs = new Map<number, ClusterInput[]>()
  const statuses = new Map<number, TrackStatus>()
  for (const r of rows) {
    const tags = parseJson<{ artist?: string; albumArtist?: string; album?: string; title?: string }>(r.tags_json, {})
    const list = inputs.get(r.library_id) ?? []
    list.push({ id: r.id, relDir: r.rel_dir, fileName: r.filename, duration: r.duration, tags: { artist: tags.artist, albumArtist: tags.albumArtist, album: tags.album, title: tags.title } })
    inputs.set(r.library_id, list)
    statuses.set(r.id, r.status)
  }
  const out: ClusterSummary[] = []
  for (const libraryId of [...inputs.keys()].sort((a, b) => a - b)) {
    const library = libraries.get(libraryId) ?? ""
    for (const c of clusterTracks(inputs.get(libraryId)!)) {
      // The same counting the Albums page does.
      const counts = { toApprove: 0, approved: 0, done: 0 }
      for (const id of c.trackIds) {
        const status = statuses.get(id)
        if (status === "approved") counts.approved++
        else if (status === "done") counts.done++
        else if (status !== "rejected") counts.toApprove++
      }
      out.push({ libraryId, library, key: c.key, kind: c.kind, artist: c.artist, album: c.album, tracks: c.trackIds.length, trackIds: c.trackIds, ...counts })
    }
  }
  cache = { on: db, fingerprint: fp, out }
  return out
}
