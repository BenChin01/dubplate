// Albums the folders never show together: the tracks matched to one MusicBrainz or
// Discogs release are put together here, wherever their files sit. A library of one big
// mixed folder and folders of a tune or two would otherwise only show "2 of this album,
// 2 of that".
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { Candidate, ExistingTags, ReleaseInfo, Settings, Track } from "../../shared/types"
import { listAlbums } from "../albums"
import { openDb, setDb } from "../db"
import { resetJobStateForTests, type JobContext } from "../jobs"
import { scoreAndSave } from "../pipeline"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { writeMp3 } from "./fixtures"

const ALBUM = "ba41a7ba-1033-4e5f-bdf8-1a55551d0802"
const SINGLE = "11111111-2222-3333-4444-555555555555"
const DISCOGS = "1234567"

/** A MusicBrainz release, as a source's hit describes it. */
const rel = (id: string, title: string, kind: ReleaseInfo["kind"], extra: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  source: "musicbrainz",
  title,
  kind,
  own: true,
  id,
  artist: "Dizzee Rascal",
  status: "Official",
  date: "2003-07-21",
  ...extra,
})

/** A MusicBrainz hit carrying the releases its recording is on. */
const mbHit = (title: string, recording: string, releases: ReleaseInfo[]): Candidate => ({
  source: "musicbrainz",
  sourceLabel: "MusicBrainz",
  artist: "Dizzee Rascal",
  artists: ["Dizzee Rascal"],
  title,
  album: releases[0]?.title,
  url: `https://musicbrainz.org/recording/${recording}`,
  externalId: recording,
  ids: { mbRecordingId: recording, mbReleaseId: releases[0]?.id, mbArtistIds: ["dizzee"] },
  sourceScore: 1,
  releases: releases.map((r) => ({ ...r, recordingId: recording })),
})

function settings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.sources = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { ...v, enabled: k === "musicbrainz" }]))
  s.scrapers = []
  s.safety.readOnly = false
  s.artwork.fetch = false
  return s
}

const ctx = () =>
  ({ job: { id: "j" }, log: () => {}, signal: new AbortController().signal, setTotal: () => {}, tick: () => {}, message: () => {}, tracksChanged: () => {}, filesChanged: () => {}, report: () => {} }) as unknown as JobContext

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-release-albums-"))
  setDb(openDb(":memory:"))
  resetJobStateForTests()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A library with these folders of files, and its tracks as they were scanned. */
async function library(folders: [string, string[]][]): Promise<Track[]> {
  for (const [folder, files] of folders) {
    const full = path.join(dir, folder)
    fs.mkdirSync(full, { recursive: true })
    for (const f of files) writeMp3(path.join(full, f))
  }
  const lib = repo.addLibrary(dir, "Music")
  await scanLibrary(lib, settings(), ctx())
  return repo.queryTracks({}).items.map((t) => repo.getTrack(t.id)!).sort((a, b) => a.filename.localeCompare(b.filename))
}

/** A track's id, by its file name. */
const idOf = (tracks: Track[], name: string) => tracks.find((t) => t.filename === name)!.id

/** Give each track its hits, and decide on them. */
function matched(byName: Record<string, Candidate[]>): void {
  for (const t of repo.queryTracks({}).items) {
    const hits = byName[t.filename]
    if (hits) repo.updateTrack(t.id, { candidates: hits })
  }
  for (const t of repo.queryTracks({}).items) scoreAndSave(repo.getTrack(t.id)!, settings())
}

/** What the file says about itself. */
function tagged(ids: number[], tags: ExistingTags): void {
  for (const id of ids) repo.updateTrack(id, { tags: { ...repo.getTrack(id)!.tags, ...tags } })
}

describe("albums put together by their release", () => {
  it("puts the tracks of one MusicBrainz release together, though their files sit in different folders", async () => {
    const tracks = await library([
      ["Crate A", ["01 - Dizzee Rascal - Sittin Here.mp3", "02 - Dizzee Rascal - Stop Dat.mp3"]],
      ["Crate B", ["03 - Dizzee Rascal - I Luv U.mp3", "04 - Dizzee Rascal - 24 Things.mp3"]],
    ])
    matched({
      "01 - Dizzee Rascal - Sittin Here.mp3": [mbHit("Sittin' Here", "rec-1", [rel(ALBUM, "Boy in da Corner", "album")])],
      "03 - Dizzee Rascal - I Luv U.mp3": [mbHit("I Luv U", "rec-3", [rel(ALBUM, "Boy in da Corner", "album")])],
    })
    const albums = listAlbums()
    expect(albums).toHaveLength(1)
    expect(albums[0]).toMatchObject({
      tracks: 2,
      toApprove: 2,
      approved: 0,
      done: 0,
      locked: false,
      releaseKey: `musicbrainz:${ALBUM}`,
      artist: "Dizzee Rascal",
    })
    expect(albums[0].ids).toEqual([idOf(tracks, "01 - Dizzee Rascal - Sittin Here.mp3"), idOf(tracks, "03 - Dizzee Rascal - I Luv U.mp3")].sort((a, b) => a - b))
    expect(albums[0].folders).toBe(2)
    expect(albums[0].title).toBe("Boy in da Corner")
    expect(["Crate A", "Crate B"]).toContain(albums[0].folder)
    expect(albums[0].libraryId).toBe(tracks[0].libraryId)
  })

  it("finds the release from the file's own tags when no decision names one, on MusicBrainz and Discogs", async () => {
    const tracks = await library([
      ["Crate A", ["01 - Dizzee Rascal - Sittin Here.mp3"]],
      ["Crate B", ["02 - Dizzee Rascal - Stop Dat.mp3"]],
      ["Crate C", ["03 - Dizzee Rascal - I Luv U.mp3"]],
      ["Crate D", ["04 - Dizzee Rascal - 24 Things.mp3"]],
    ])
    tagged([idOf(tracks, "01 - Dizzee Rascal - Sittin Here.mp3"), idOf(tracks, "02 - Dizzee Rascal - Stop Dat.mp3")], { mbReleaseId: ALBUM })
    tagged([idOf(tracks, "04 - Dizzee Rascal - 24 Things.mp3")], { discogsReleaseId: DISCOGS })
    tagged([idOf(tracks, "03 - Dizzee Rascal - I Luv U.mp3")], { discogsReleaseId: DISCOGS })
    const albums = listAlbums()
    expect(albums).toHaveLength(2)
    expect(albums.map((a) => a.releaseKey).sort()).toEqual([`discogs:${DISCOGS}`, `musicbrainz:${ALBUM}`].sort())
    for (const a of albums) {
      expect(a.folders).toBe(2)
      expect(a.ids).toHaveLength(2)
      expect(a.tracks).toBe(2)
    }
    // A release only one track is on is left out.
    expect(listAlbums()).toHaveLength(2)
  })

  it("takes tracks of the same release from other folders into a folder album, as one album", async () => {
    const tracks = await library([
      ["Boy In Da Corner (2003)", ["01 - Dizzee Rascal - Sittin Here.mp3", "02 - Dizzee Rascal - Stop Dat.mp3", "03 - Dizzee Rascal - I Luv U.mp3"]],
      ["Singles", ["04 - Dizzee Rascal - 24 Things.mp3"]],
    ])
    matched({
      "01 - Dizzee Rascal - Sittin Here.mp3": [mbHit("Sittin' Here", "rec-1", [rel(ALBUM, "Boy in da Corner", "album")])],
      "02 - Dizzee Rascal - Stop Dat.mp3": [mbHit("Stop Dat", "rec-2", [rel(ALBUM, "Boy in da Corner", "album")])],
      "03 - Dizzee Rascal - I Luv U.mp3": [mbHit("I Luv U", "rec-3", [rel(ALBUM, "Boy in da Corner", "album")])],
      "04 - Dizzee Rascal - 24 Things.mp3": [mbHit("24 Things", "rec-4", [rel(ALBUM, "Boy in da Corner", "album")])],
    })
    const albums = listAlbums()
    expect(albums).toHaveLength(1)
    expect(albums[0].tracks).toBe(4)
    expect(albums[0].ids).toHaveLength(4)
    expect(albums[0].ids).toEqual(tracks.map((t) => t.id).sort((a, b) => a - b))
    expect(albums[0].folders).toBe(2)
    expect(albums[0].releaseKey).toBe(`musicbrainz:${ALBUM}`)
    expect(albums[0].title).toBe("Boy in da Corner")
  })

  it("leaves out tracks with no release, unless their folder makes an album of them", async () => {
    const tracks = await library([
      ["Crate A", ["01 - Dizzee Rascal - Sittin Here.mp3", "02 - Dizzee Rascal - Stop Dat.mp3"]],
      ["Crate B", ["03 - Dizzee Rascal - I Luv U.mp3"]],
    ])
    matched({
      "01 - Dizzee Rascal - Sittin Here.mp3": [mbHit("Sittin' Here", "rec-1", [rel(ALBUM, "Boy in da Corner", "album")])],
      "03 - Dizzee Rascal - I Luv U.mp3": [mbHit("I Luv U", "rec-3", [rel(SINGLE, "Stop Dat", "single")])],
    })
    // Each release has only one track on it, and the mixed folders are a crate of singles.
    expect(listAlbums()).toEqual([])

    // Tagged as one album instead, the folder is an album whatever its release is.
    tagged(tracks.map((t) => t.id), { album: "Boy In Da Corner" })
    expect(listAlbums()).toHaveLength(1)
    // Only the two tracks of "Crate A": "Crate B" holds one track, so it's never a folder album.
    expect(listAlbums()[0].tracks).toBe(2)
  })

  it("keeps two libraries apart", async () => {
    for (const root of ["One", "Two"]) {
      fs.mkdirSync(path.join(dir, root), { recursive: true })
      writeMp3(path.join(dir, root, "01 - Dizzee Rascal - Sittin Here.mp3"))
    }
    for (const root of ["One", "Two"]) {
      const lib = repo.addLibrary(path.join(dir, root), `Library ${root}`)
      await scanLibrary(lib, settings(), ctx())
    }
    const tracks = repo.queryTracks({}).items.map((t) => repo.getTrack(t.id)!)
    tagged(tracks.map((t) => t.id), { mbReleaseId: ALBUM })
    // One track per folder, and one library each: nothing to put together.
    expect(listAlbums()).toEqual([])
  })

  it("still lists a folder album that has no release info at all, as before", async () => {
    const tracks = await library([["Crate", ["01 - Dizzee Rascal - Sittin Here.mp3", "02 - Dizzee Rascal - Stop Dat.mp3", "03 - Track 03.mp3"]]])
    tagged(tracks.map((t) => t.id), { album: "Boy In Da Corner" })
    const albums = listAlbums()
    expect(albums).toHaveLength(1)
    expect(albums[0]).toMatchObject({ folder: path.join("Crate"), tracks: 3, toApprove: 3, locked: false })
    expect(albums[0]).not.toHaveProperty("ids")
    expect(albums[0]).not.toHaveProperty("releaseKey")
  })

  it("gives a folder album a release only when more than half its tracks are on it", async () => {
    const tracks = await library([
      ["Boy In Da Corner (2003)", ["01.mp3", "02.mp3", "03.mp3", "04.mp3"]],
      ["Singles", ["05.mp3", "06.mp3", "07.mp3", "08.mp3"]],
    ])
    tagged(tracks.map((t) => t.id), { album: "Boy In Da Corner" })
    // "Boy In Da Corner (2003)" has 3 of its 4 tracks on the release, "Singles" 2 of 4:
    // only the bigger folder is more than half on it.
    tagged(["01.mp3", "02.mp3", "03.mp3", "05.mp3", "06.mp3"].map((n) => idOf(tracks, n)), { mbReleaseId: ALBUM })
    const albums = listAlbums()
    expect(albums).toHaveLength(2)
    const corner = albums.find((a) => a.folder === path.join("Boy In Da Corner (2003)"))!
    const singles = albums.find((a) => a.folder === path.join("Singles"))!
    // Three of the four are on the release: more than half, so the folder is that album.
    expect(corner.releaseKey).toBe(`musicbrainz:${ALBUM}`)
    expect(corner.tracks).toBe(4)
    expect(corner.ids).toHaveLength(4)
    // Only half of "Singles" is on it: it stays a folder album with no release, and takes nothing.
    expect(singles).not.toHaveProperty("releaseKey")
    expect(singles).not.toHaveProperty("ids")
  })

  it("makes two folder albums of one release a single card", async () => {
    const tracks = await library([
      ["Boy In Da Corner (2003)", ["01.mp3", "02.mp3", "03.mp3"]],
      ["Boy In Da Corner (Disc 2)", ["04.mp3", "05.mp3", "06.mp3"]],
    ])
    tagged(tracks.map((t) => t.id), { album: "Boy In Da Corner", mbReleaseId: ALBUM })
    repo.updateTrack(idOf(tracks, "01.mp3"), { status: "done" })
    repo.updateTrack(idOf(tracks, "04.mp3"), { status: "done" })
    const albums = listAlbums()
    expect(albums).toHaveLength(1)
    expect(albums[0]).toMatchObject({ tracks: 6, toApprove: 4, done: 2, approved: 0, locked: false, releaseKey: `musicbrainz:${ALBUM}` })
    expect(albums[0].ids).toHaveLength(6)
    expect(albums[0].folders).toBe(2)
  })

  it("never joins tracks into an album of more than MAX_RELEASE_TRACKS", async () => {
    await library([
      ["One", Array.from({ length: 160 }, (_, i) => `01 - Track ${i}.mp3`)],
      ["Two", Array.from({ length: 160 }, (_, i) => `02 - Track ${i}.mp3`)],
    ])
    // library() hands back one page of tracks, so every id is asked for by its own here.
    const ids = repo.queryTracks({ limit: 1000 }).items.map((t) => t.id)
    tagged(ids, { album: "Boy In Da Corner", mbReleaseId: ALBUM })
    expect(ids).toHaveLength(320)
    // 320 tracks are on the release, but joining the two folders would pass the limit: two cards.
    const albums = listAlbums()
    expect(albums).toHaveLength(2)
    for (const a of albums) expect(a.tracks).toBe(160)
  })
})
