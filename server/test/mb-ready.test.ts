// Ready to add to MusicBrainz: an album the owner has saved whose tracks are all
// approved or cut, and whose lock has no MusicBrainz release behind it - adding the
// release is then one tap. An album already on MusicBrainz, or one with a track still
// to go, isn't offered.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { AlbumLock, ReleaseInfo, Settings } from "../../shared/types"
import { listMbReady } from "../mb-ready"
import { openDb, setDb } from "../db"
import { resetJobStateForTests, type JobContext } from "../jobs"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { writeMp3 } from "./fixtures"

function settings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.sources = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { ...v, enabled: false }]))
  s.scrapers = []
  s.safety.readOnly = false
  s.artwork.fetch = false
  return s
}

let dir: string
const ctx = () => ({ job: { id: "j" }, log: () => {}, signal: new AbortController().signal, setTotal: () => {}, tick: () => {}, message: () => {}, tracksChanged: () => {}, filesChanged: () => {}, report: () => {} }) as unknown as JobContext

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-mb-ready-"))
  setDb(openDb(":memory:"))
  resetJobStateForTests()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A library of the given files, their track ids back in file-name order. */
async function scan(files: [string, string][]): Promise<number[]> {
  const lib = repo.addLibrary(dir, "Music")
  for (const [folder, name] of files) {
    const full = path.join(dir, folder)
    fs.mkdirSync(full, { recursive: true })
    writeMp3(path.join(full, name))
  }
  await scanLibrary(lib, settings(), ctx())
  return repo.queryTracks({ sort: "filename", dir: "asc" }).items.map((t) => t.id)
}

const mbRelease: ReleaseInfo = { source: "musicbrainz", title: "Landlord", kind: "album", own: true, id: "ba41a7ba" }
const discogsRelease: ReleaseInfo = { source: "discogs", title: "Landlord", kind: "album", own: true, id: "1234567" }

function lock(trackIds: number[], release?: ReleaseInfo): AlbumLock {
  return { trackIds: [...trackIds].sort((a, b) => a - b), title: "Landlord", albumArtist: "Giggs", year: 2009, by: "person", at: new Date().toISOString(), ...(release ? { release } : {}) }
}

const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b)

describe("mb-ready", () => {
  it("lists an album whose tracks are all cut and that MusicBrainz has never heard of", async () => {
    const ids = await scan([["Giggs/Landlord", "01 - Giggs - Landlord.mp3"], ["Giggs/Landlord", "02 - Giggs - Round Here.mp3"]])
    for (const id of ids) repo.updateTrack(id, { status: "done" })
    repo.updateTrack(ids[0], { albumLock: lock(ids) })
    expect(listMbReady()).toEqual([{ title: "Landlord", albumArtist: "Giggs", year: 2009, trackIds: sorted(ids), tracks: 2, source: "none" }])
  })

  it("leaves an album MusicBrainz already knows alone", async () => {
    const ids = await scan([["Giggs/Landlord", "01 - Giggs - Landlord.mp3"], ["Giggs/Landlord", "02 - Giggs - Round Here.mp3"]])
    for (const id of ids) repo.updateTrack(id, { status: "done" })
    repo.updateTrack(ids[0], { albumLock: lock(ids, mbRelease) })
    expect(listMbReady()).toEqual([])
  })

  it("lists an album only known from Discogs, saying so", async () => {
    const ids = await scan([["Giggs/Landlord", "01 - Giggs - Landlord.mp3"], ["Giggs/Landlord", "02 - Giggs - Round Here.mp3"]])
    for (const id of ids) repo.updateTrack(id, { status: "done" })
    repo.updateTrack(ids[0], { albumLock: lock(ids, discogsRelease) })
    expect(listMbReady()).toEqual([{ title: "Landlord", albumArtist: "Giggs", year: 2009, trackIds: sorted(ids), tracks: 2, source: "discogs" }])
  })

  it("waits while a track of the album is still to go", async () => {
    const ids = await scan([["Giggs/Landlord", "01 - Giggs - Landlord.mp3"], ["Giggs/Landlord", "02 - Giggs - Round Here.mp3"]])
    for (const id of ids) repo.updateTrack(id, { status: "done" })
    repo.updateTrack(ids[1], { status: "review" })
    repo.updateTrack(ids[0], { albumLock: lock(ids) })
    expect(listMbReady()).toEqual([])
  })

  it("sorts by album artist, then title", async () => {
    const [zed, ade] = await scan([
      ["Zeke/Zep", "01 - Zeke - One.mp3"],
      ["Giggs/Landlord", "01 - Giggs - Landlord.mp3"],
    ])
    for (const id of [zed, ade]) repo.updateTrack(id, { status: "done" })
    repo.updateTrack(zed, { albumLock: { ...lock([zed]), albumArtist: "Zeke", title: "Zep" } })
    repo.updateTrack(ade, { albumLock: { ...lock([ade]), albumArtist: "Giggs", title: "Landlord" } })
    expect(listMbReady().map((a) => a.albumArtist)).toEqual(["Giggs", "Zeke"])
  })
})
