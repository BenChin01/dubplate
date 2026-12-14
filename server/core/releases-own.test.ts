// written by the job
// Owner's rule: a song is never filed under a compilation, DJ mix or someone else's
// release (a DJ's 50-track mixtape) when the artist's OWN album, EP or single with
// this same version on it exists - so a wrong old tag doesn't keep it on the compilation.
import { describe, expect, it } from "vitest"
import type { ReleaseInfo } from "../../shared/types"
import { pickRelease, type ReleaseContext } from "./releases"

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

const base = (extra: Partial<ReleaseContext> = {}): ReleaseContext => ({
  artists: ["Dizzee Rascal"],
  folders: [],
  duration: 200,
  filename: "01 Dizzee Rascal - Sittin Here.mp3",
  fingerprintRecordings: new Set<string>(),
  preferOwn: true,
  ...extra,
})

describe("a song's own release beats someone else's", () => {
  it("takes a track off the compilation its album tag names, when the artist's own album has this version", () => {
    const releases = [
      rel("best", "Best of 2000s", "compilation", { own: false, artist: "Various Artists", length: 200 }),
      rel("own", "Boy in da Corner", "album", { length: 205 }),
    ]
    const c = pickRelease(releases, base({ albumTag: "Best of 2000s" }))
    expect(c!.release.id).toBe("own")
    expect(c!.reason).toContain("artist's own album")
  })

  it("takes it off someone else's mixtape the tag names", () => {
    const releases = [
      rel("mix", "Vlad Presents Mixtape", "mixtape", { own: false, artist: "DJ Vlad", length: 200 }),
      rel("own", "Boy in da Corner", "album", { length: 200 }),
    ]
    const c = pickRelease(releases, base({ albumTag: "Vlad Presents Mixtape" }))
    expect(c!.release.id).toBe("own")
    expect(c!.reason).toContain("artist's own album")
  })

  it("leaves the tagged compilation alone when the own release is a different version", () => {
    const releases = [
      rel("best", "Best of 2000s", "compilation", { own: false, artist: "Various Artists", length: 200 }),
      // 40 s longer: not this version, so the tag still stands.
      rel("own", "Boy in da Corner", "album", { length: 240 }),
    ]
    const c = pickRelease(releases, base({ albumTag: "Best of 2000s" }))
    expect(c!.release.id).toBe("best")
  })

  it("keeps an album the tag names when it's the artist's own", () => {
    const releases = [
      rel("best", "Best of 2000s", "compilation", { own: false, artist: "Various Artists", length: 200 }),
      rel("own", "Boy in da Corner", "album", { length: 200 }),
    ]
    const c = pickRelease(releases, base({ albumTag: "Boy in da Corner" }))
    expect(c!.release.id).toBe("own")
    expect(c!.reason).toBe("the file's album tag names this album")
  })

  it("takes a track off the compilation its folder is named after", () => {
    const releases = [
      rel("best", "Best of 2000s", "compilation", { own: false, artist: "Various Artists", length: 200 }),
      rel("own", "Boy in da Corner", "album", { length: 200 }),
    ]
    const c = pickRelease(releases, base({ folders: ["Best of 2000s"] }))
    expect(c!.release.id).toBe("own")
    expect(c!.reason).toContain("folder named")
  })

  it("keeps a continuous mix on the DJ mix, whatever its tag says", () => {
    const releases = [
      rel("mix", "Reggae Mix", "dj-mix", { own: false, length: 45 * 60 }),
      rel("own", "Boy in da Corner", "album", { length: 45 * 60 }),
    ]
    const c = pickRelease(releases, base({ duration: 45 * 60, albumTag: "Reggae Mix" }))
    expect(c!.release.id).toBe("mix")
    expect(c!.reason).toBe("the file's album tag names this DJ mix")
  })

  it("takes the first release the sources listed when the owner'd rather not have the artist's own", () => {
    const releases = [
      rel("best", "Best of 2000s", "compilation", { own: false, artist: "Various Artists", length: 200 }),
      rel("own", "Boy in da Corner", "album", { length: 200 }),
    ]
    const c = pickRelease(releases, base({ albumTag: "Best of 2000s", preferOwn: false }))
    expect(c!.release.id).toBe("best")
    expect(c!.reason).toBe("the first release the sources listed")
  })
})
