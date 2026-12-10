// The version a file names and the version a source's title names mustn't both end up in one
// file name. Decision does have `version` (shared/types.ts), and a CandidateCluster's
// representative is exposed as its `title`, so that is what's checked below.
import { describe, expect, it } from "vitest"
import type { AiParse, Candidate } from "../../shared/types"
import { scoreTrack, type ScoreInput } from "../core/confidence"
import { versionMatch } from "../core/normalize"
import { parseFilename } from "../core/filename-parser"

const thresholds = { autoThreshold: 90, reviewThreshold: 60, parseOnlyMax: 75 }
const weights = { musicbrainz: 1, discogs: 0.95, itunes: 0.85, deezer: 0.8, lastfm: 0.6, bandcamp: 0.75, acoustid: 1.3 }

function ai(partial: Partial<AiParse>): AiParse {
  return {
    artists: [],
    featuring: [],
    title: "",
    confidence: 0.9,
    reasoning: "test",
    alternatives: [],
    searchQueries: [],
    provider: "test",
    model: "test-model",
    ...partial,
  }
}

function cand(source: Candidate["source"], artist: string, title: string, extra: Partial<Candidate> = {}): Candidate {
  return { source, sourceLabel: source, artist, title, ...extra }
}

function input(over: Partial<ScoreInput>): ScoreInput {
  return { heuristic: null, ai: null, tags: {}, candidates: [], duration: null, weights, thresholds, ...over }
}

/** The real file: a named version in the file's name, the AI reading it. */
function realFile(over: Partial<ScoreInput>): ScoreInput {
  return input({
    heuristic: parseFilename("4hero - Hold It Down - 04 - Hold It Down (Osunlade's Diaspora remix).mp3"),
    ai: ai({ artists: ["4hero"], title: "Hold It Down", version: "Osunlade's Diaspora Remix", confidence: 0.9 }),
    ...over,
  })
}

describe("versionMatch", () => {
  it("calls a part naming every word of the file's version this file's own", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Osunlade's Diaspora remix)")).toBe("same")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Osunlade Diaspora Mix)")).toBe("same")
  })

  it("calls a part naming a different remix another version", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Kaidi Tatham remix)")).toBe("other")
    expect(versionMatch("VIP", "Shake Ur Body (Dub)")).toBe("other")
  })

  it("says nothing when the title has no version part, or the file names no version", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down")).toBe("none")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (feat. Ursula Rucker)")).toBe("none")
    expect(versionMatch(undefined, "Hold It Down (Kaidi Tatham remix)")).toBe("none")
    expect(versionMatch("Remix", "Hold It Down (Kaidi Tatham remix)")).toBe("none")
    expect(versionMatch("VIP", "Shake Ur Body (VIP)")).toBe("same")
  })
})

describe("a file's version and a source's version", () => {
  it("doesn't give the file both a source's version and its own", () => {
    const d = scoreTrack(
      realFile({
        candidates: [
          cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham remix)", { album: "DJ-Kicks: Vikter Duplaix" }),
          cand("discogs", "4hero", "Hold It Down (Osunlade's Diaspora remix)", { album: "Hold It Down" }),
          cand("deezer", "4hero", "Hold It Down"),
        ],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
    expect(d.title).not.toMatch(/tatham/i)
    expect(`${d.title} ${d.version ?? ""}`.toLowerCase().split("osunlade").length - 1).toBe(1)
    expect(d.clusters[0].title).not.toMatch(/kaidi/i)
  })

  it("doesn't when the other version comes last", () => {
    const d = scoreTrack(
      realFile({
        candidates: [
          cand("discogs", "4hero", "Hold It Down (Osunlade's Diaspora remix)", { album: "Hold It Down" }),
          cand("deezer", "4hero", "Hold It Down"),
          cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham remix)", { album: "DJ-Kicks: Vikter Duplaix" }),
        ],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
    expect(d.title).not.toMatch(/tatham/i)
    expect(`${d.title} ${d.version ?? ""}`.toLowerCase().split("osunlade").length - 1).toBe(1)
    expect(d.clusters[0].title).not.toMatch(/kaidi/i)
  })

  it("leaves no title from a candidate naming another version when it's the only hit", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham remix)", { album: "DJ-Kicks: Vikter Duplaix" })],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
    expect(d.status).not.toBe("matched")
  })

  it("changes nothing for a file with no version", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("4hero - Hold It Down.mp3"),
        ai: ai({ artists: ["4hero"], title: "Hold It Down" }),
        candidates: [cand("deezer", "4hero", "Hold It Down"), cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham remix)")],
      })
    )
    expect(d.title.startsWith("Hold It Down")).toBe(true)
  })

  it("keeps a fingerprint's relevance: it is the audio itself", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95 })],
      })
    )
    expect(d.clusters.length).toBeGreaterThan(0)
    expect(d.clusters[0].candidates.some((c) => c.fingerprint)).toBe(true)
  })
})
