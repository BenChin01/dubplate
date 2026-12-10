// Which cover gets offered for a track: the release Dubplate chose for it comes
// first, not whatever a search hit's own first release happened to be.
import { describe, expect, it } from "vitest"
import type { Candidate, CandidateCluster, Decision, ReleaseInfo, Track } from "../../shared/types"
import { artworkCandidates } from "../art"

const TITLE = "Hold It Down (Osunlade's Diaspora Remix)"
const MBID = "e73c5eb2-131d-4f3e-acd8-e97a1dddf8f7"

const hit = (extra: Partial<Candidate> = {}): Candidate => ({
  source: "musicbrainz",
  sourceLabel: "MusicBrainz",
  artist: "4hero",
  title: TITLE,
  ...extra,
})

const release = (extra: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  source: "musicbrainz",
  title: "Hold It Down",
  kind: "single",
  own: true,
  ...extra,
})

const cluster = (candidates: Candidate[]): CandidateCluster[] => [
  { artist: "4hero", title: TITLE, sources: ["musicbrainz"], support: 1, relevance: 1, candidates },
]

const decision = (extra: Partial<Decision> = {}): Decision =>
  ({
    artists: ["4hero"],
    featuring: [],
    artist: "4hero",
    title: TITLE,
    confidence: 95,
    status: "matched",
    basis: "sources",
    factors: [],
    clusters: [],
    warnings: [],
    ...extra,
  }) as unknown as Decision

/** Only the fields artworkCandidates reads. */
const track = (d: Decision | null): Track => ({ decision: d }) as unknown as Track

const urls = (t: Track) => artworkCandidates(t).map((l) => l.url)

describe("the cover offered for a track", () => {
  it("leads with the release Dubplate chose, then its release group", () => {
    const t = track(
      decision({
        clusters: cluster([hit({ artwork: "https://example.com/loungin.jpg", releases: [release({ title: "Loungin'", kind: "compilation", own: false })] })]),
        release: { release: release({ id: MBID, groupId: "rg-id" }), reason: "the artist's own single", considered: 1 },
      })
    )
    expect(urls(t).slice(0, 2)).toEqual([
      `https://coverartarchive.org/release/${MBID}/front-1200`,
      "https://coverartarchive.org/release-group/rg-id/front-1200",
    ])
  })

  it("adds only the release address when the chosen release has no group", () => {
    const t = track(decision({ clusters: cluster([]), release: { release: release({ id: MBID }), reason: "", considered: 1 } }))
    expect(urls(t)).toEqual([`https://coverartarchive.org/release/${MBID}/front-1200`])
  })

  it("puts a hit whose first release is a compilation behind the artist's own single", () => {
    const t = track(
      decision({
        clusters: cluster([
          hit({ artwork: "https://example.com/loungin.jpg", releases: [release({ title: "Loungin'", kind: "compilation", own: false })] }),
          hit({ artwork: "https://example.com/single.jpg", releases: [release()] }),
        ]),
      })
    )
    expect(urls(t)).toEqual(["https://example.com/single.jpg", "https://example.com/loungin.jpg"])
  })

  it("keeps a pinned hit ahead of the chosen release's cover", () => {
    const t = track(
      decision({
        clusters: cluster([hit({ artwork: "https://example.com/pinned.jpg", pinned: true, releases: [release({ kind: "compilation", own: false })] })]),
        release: { release: release({ id: MBID, groupId: "rg-id" }), reason: "", considered: 1 },
      })
    )
    expect(urls(t)[0]).toBe("https://example.com/pinned.jpg")
  })

  it("offers only the hits' covers when no release was chosen", () => {
    const t = track(decision({ clusters: cluster([hit({ artwork: "https://example.com/a.jpg" }), hit({ artwork: "https://example.com/b.jpg" })]) }))
    expect(urls(t)).toEqual(["https://example.com/a.jpg", "https://example.com/b.jpg"])
  })

  it("adds no Cover Art Archive leads for a Discogs release", () => {
    const t = track(
      decision({
        clusters: cluster([hit({ artwork: "https://example.com/a.jpg", releases: [release({ source: "discogs", id: "42" })] })]),
        release: { release: release({ source: "discogs", id: "42", groupId: undefined }), reason: "", considered: 1 },
      })
    )
    expect(urls(t)).toEqual(["https://example.com/a.jpg"])
  })
})
