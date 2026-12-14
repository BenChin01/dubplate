// A folder of one artist's songs is never kept together on a compilation, DJ mix or
// someone else's mixtape just because every song happens to be on it (a DJ's 50-track
// mixtape with three of them on isn't the artist's album). Such an option is still
// offered - the Albums page lets a person choose it by hand - it just sorts after the
// artist's own releases and never keeps the folder together on its own.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Candidate, ReleaseInfo, Settings, Track } from "../../shared/types"
import { albumOptions, keepAlbumsTogether } from "../albums"
import { openDb, setDb } from "../db"
import { resetJobStateForTests, type JobContext } from "../jobs"
import { scoreAndSave } from "../pipeline"
import { recordFolder } from "../positions"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { writeMp3 } from "./fixtures"

const ALBUM = "ba41a7ba-1033-4e5f-bdf8-1a55551d0802"
const SINGLE = "11111111-2222-3333-4444-555555555555"
const ALBUM_B = "3c3c3c3c-4d4d-5e5e-6f6f-707070707070"
const COMP = "99999999-8888-7777-6666-555555555555"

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
/** A label sampler: not the artist's own, so it ranks like a compilation (see releaseRank). */
const COMPILATION = rel(COMP, "Grime Classics", "compilation", { own: false, artist: "Various Artists" })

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

/** Nothing is looked up: these tests are about which option a folder sorts on, not about fetching. */
function stub() {
  vi.stubGlobal("fetch", async (_input: string | URL | Request) => new Response("{}", { status: 404 }))
}

function settings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.sources = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { ...v, enabled: k === "musicbrainz" }]))
  s.scrapers = []
  s.safety.readOnly = false
  s.artwork.fetch = false
  return s
}

const ctx = () => ({ job: { id: "j" }, log: () => {}, signal: new AbortController().signal, setTotal: () => {}, tick: () => {}, message: () => {}, tracksChanged: () => {}, filesChanged: () => {}, report: () => {} }) as unknown as JobContext

/** ID3v2.3's length: four bytes, seven bits each. */
const synchsafe = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])

/**
 * A valid mp3 whose own tags name an album: `albumOptions` reads the file's tags from
 * what the scan found (`t.original?.tags`), so a compilation a folder is kept on by
 * its own tags has to be in the file, not patched onto the row.
 */
function writeTaggedMp3(file: string, album: string) {
  writeMp3(file)
  const text = Buffer.from(album, "ascii")
  const frame = Buffer.concat([Buffer.from("TALB", "ascii"), Buffer.alloc(4), Buffer.from([0, 0]), Buffer.from([0]), text])
  frame.writeUInt32BE(text.length + 1, 4)
  const header = Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.from([3, 0, 0]), synchsafe(frame.length)])
  fs.writeFileSync(file, Buffer.concat([header, frame, fs.readFileSync(file)]))
}

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-album-own-"))
  setDb(openDb(":memory:"))
  resetJobStateForTests()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

interface Song {
  name: string
  title: string
  /** the releases the sources list for this track, best first */
  releases: ReleaseInfo[]
  /** the album the file's own tags name, when it names one */
  albumTag?: string
}

/** A folder of one artist's songs, each track decided on its own from its own hits. */
async function folderOf(songs: Song[], folderName = "Boy In Da Corner (2003)"): Promise<Track[]> {
  const folder = path.join(dir, "Dizzee Rascal", folderName)
  fs.mkdirSync(folder, { recursive: true })
  for (const s of songs) {
    const file = path.join(folder, s.name)
    if (s.albumTag) writeTaggedMp3(file, s.albumTag)
    else writeMp3(file)
  }
  const lib = repo.addLibrary(dir, "Music")
  await scanLibrary(lib, settings(), ctx())
  for (const [i, row] of repo.queryTracks({ sort: "filename", dir: "asc" }).items.entries()) {
    repo.updateTrack(row.id, { candidates: [mbHit(songs[i].title, `rec-${i + 1}`, songs[i].releases)] })
    scoreAndSave(repo.getTrack(row.id)!, settings())
  }
  return repo.queryTracks({ sort: "filename", dir: "asc" }).items.map((t) => repo.getTrack(t.id)!)
}

/** Three of one artist's songs, all of them also on a label sampler. */
const threeOwnAlbums: Song[] = [
  { name: "01 - Dizzee Rascal - Sittin Here.mp3", title: "Sittin Here", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
  { name: "02 - Dizzee Rascal - Stop Dat.mp3", title: "Stop Dat", releases: [rel(SINGLE, "Stop Dat", "single", { date: "2003-05-01" }), COMPILATION] },
  { name: "03 - Dizzee Rascal - I Luv U.mp3", title: "I Luv U", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
]

describe("a folder of one artist's songs is never kept together on someone else's compilation", () => {
  it("offers the artist's own album first, not the compilation every song also appears on", async () => {
    stub()
    const tracks = await folderOf(threeOwnAlbums)
    const { options } = albumOptions(tracks, recordFolder(tracks[0].relDir))
    expect(options[0]).toMatchObject({ key: "boy in da corner", covers: 2 })
    expect(options[0].compilation).toBeUndefined()
    // Still offered - the Albums page lets a person choose it by hand - but never first.
    const comp = options.find((o) => o.key === "grime classics")
    expect(comp).toMatchObject({ covers: 3, compilation: true })
    expect(options.findIndex((o) => o.key === "grime classics")).toBeGreaterThan(0)
  })

  it("keeps nothing together when the only release the folder shares is someone else's compilation", async () => {
    stub()
    const tracks = await folderOf([
      { name: "01 - Dizzee Rascal - Sittin Here.mp3", title: "Sittin Here", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
      { name: "02 - Dizzee Rascal - Meaningless.mp3", title: "Meaningless", releases: [rel(ALBUM_B, "Meaningless", "album"), COMPILATION] },
      { name: "03 - Dizzee Rascal - I Luv U.mp3", title: "I Luv U", releases: [rel(SINGLE, "Stop Dat", "single", { date: "2003-05-01" }), COMPILATION] },
    ])
    expect(await keepAlbumsTogether(tracks.map((t) => t.id), settings(), ctx())).toBe(0)
    expect(tracks.map((t) => repo.getTrack(t.id)!.albumLock)).toEqual([null, null, null])
  })

  it("still keeps a folder of the artist's own album together", async () => {
    stub()
    const tracks = await folderOf([
      { name: "01 - Dizzee Rascal - Sittin Here.mp3", title: "Sittin Here", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
      { name: "02 - Dizzee Rascal - Stop Dat.mp3", title: "Stop Dat", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
      { name: "03 - Dizzee Rascal - I Luv U.mp3", title: "I Luv U", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
    ])
    expect(await keepAlbumsTogether(tracks.map((t) => t.id), settings(), ctx())).toBe(1)
    const after = tracks.map((t) => repo.getTrack(t.id)!)
    expect(after.map((t) => t.albumLock?.by)).toEqual(["auto", "auto", "auto"])
    expect(after.map((t) => t.albumLock?.title)).toEqual(["Boy in da Corner", "Boy in da Corner", "Boy in da Corner"])
  })

  it("lets the files' own album tags name the compilation: it's first, as before", async () => {
    stub()
    const tracks = await folderOf(threeOwnAlbums.map((s) => ({ ...s, albumTag: "Grime Classics" })), "Grime Classics")
    expect(await keepAlbumsTogether(tracks.map((t) => t.id), settings(), ctx())).toBe(1)
    expect(tracks.map((t) => repo.getTrack(t.id)!.albumLock?.title)).toEqual(["Grime Classics", "Grime Classics", "Grime Classics"])
  })
})
