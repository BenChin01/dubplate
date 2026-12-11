import { describe, expect, it } from "vitest"
import type { AiParse, Candidate } from "../../shared/types"
import { scoreTrack, type ScoreInput } from "./confidence"
import { sameKindAs, versionKinds, versionParts } from "./normalize"
import { parseFilename } from "./filename-parser"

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

describe("scoreTrack", () => {
  it("auto-matches when several sources agree with the reading", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("03 - skepta - shutdown.mp3"),
        ai: ai({ artists: ["Skepta"], title: "Shutdown", confidence: 0.95 }),
        duration: 180,
        candidates: [
          cand("musicbrainz", "Skepta", "Shutdown", { duration: 181 }),
          cand("itunes", "Skepta", "Shutdown"),
          cand("deezer", "Skepta", "Shutdown"),
          cand("deezer", "Skepta", "That's Not Me"),
        ],
      })
    )
    expect(d.status).toBe("matched")
    expect(d.confidence).toBeGreaterThanOrEqual(90)
    expect(d.basis).toBe("sources")
    expect(d.artist).toBe("Skepta")
    expect(d.title).toBe("Shutdown")
    expect(d.clusters[0].sources).toEqual(expect.arrayContaining(["musicbrainz", "itunes", "deezer"]))
  })

  it("takes the riddim a riddim database gives, unless the reading already names one", () => {
    const tune = (riddim?: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Ring The Alarm", riddim }),
          weights: { ...weights, riddimguide: 0.75, reggaefever: 0.8 },
          candidates: [cand("musicbrainz", "Tenor Saw", "Ring The Alarm"), cand("riddimguide", "Tenor Saw", "Ring The Alarm", { riddim: "Stalag", label: "Techniques", year: 1985 })],
        })
      )
    expect(tune()).toMatchObject({ riddim: "Stalag", label: "Techniques", year: 1985 })
    expect(tune("Stalag 17").riddim).toBe("Stalag 17")
  })

  it("uses the source spelling but keeps the file's version", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["chronixx"], title: "here comes trouble", version: "Dubplate" }),
        candidates: [cand("musicbrainz", "Chronixx", "Here Comes Trouble"), cand("itunes", "Chronixx", "Here Comes Trouble")],
      })
    )
    expect(d.artists).toEqual(["Chronixx"])
    expect(d.title).toBe("Here Comes Trouble")
    expect(d.version).toBe("Dubplate")
  })

  it("caps parse-only readings below the auto threshold", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("12_buju_banton_vs_beenie_man_live_93_dubplate.mp3"),
        ai: ai({ artists: ["Buju Banton", "Beenie Man"], relation: "vs", title: "Live Clash", year: 1993, version: "Dubplate", confidence: 0.85 }),
      })
    )
    expect(d.confidence).toBeLessThanOrEqual(75)
    expect(d.status).not.toBe("matched")
    expect(d.warnings.join(" ")).toMatch(/No source confirmation/)
  })

  it("flags conflicts when strong clusters disagree", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Ring the Alarm", confidence: 0.6, alternatives: [{ artists: ["Tenor Saw"], title: "Fever" }] }),
        candidates: [
          cand("musicbrainz", "Tenor Saw", "Ring the Alarm"),
          cand("itunes", "Tenor Saw", "Ring the Alarm"),
          cand("discogs", "Tenor Saw", "Fever"),
          cand("deezer", "Tenor Saw", "Fever"),
        ],
      })
    )
    expect(d.status).toBe("conflict")
    expect(d.warnings.join(" ")).toMatch(/disagree/)
  })

  it("matches Title - Artist filenames via the swapped orientation", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("Murder She Wrote - Chaka Demus & Pliers.mp3"),
        candidates: [cand("musicbrainz", "Chaka Demus & Pliers", "Murder She Wrote"), cand("itunes", "Chaka Demus & Pliers", "Murder She Wrote")],
      })
    )
    expect(d.clusters.length).toBeGreaterThan(0)
    expect(d.clusters[0].relevance).toBeGreaterThan(0.8)
  })

  it("trusts an audio fingerprint over a useless filename", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("track 07.mp3"),
        candidates: [cand("acoustid", "Super Cat", "Ghetto Red Hot", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.basis).toBe("sources")
    expect(d.artists).toEqual(["Super Cat"])
    expect(d.factors.some((f) => f.key === "fingerprint")).toBe(true)
  })

  it("keeps duos credited as one act intact when respelling", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["chaka demus & pliers"], title: "murder she wrote" }),
        candidates: [cand("musicbrainz", "Chaka Demus & Pliers", "Murder She Wrote"), cand("itunes", "Chaka Demus & Pliers", "Murder She Wrote")],
      })
    )
    expect(d.artists).toEqual(["Chaka Demus & Pliers"])
  })

  it("respells each clash artist from the source credit", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["buju banton", "beenie man"], relation: "vs", title: "Murderer" }),
        candidates: [cand("musicbrainz", "Buju Banton", "Murderer"), cand("itunes", "Buju Banton", "Murderer")],
      })
    )
    expect(d.artists).toEqual(["Buju Banton", "beenie man"])
  })

  it("ignores irrelevant hits", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Kano"], title: "P's and Q's" }),
        candidates: [cand("itunes", "Taylor Swift", "Shake It Off")],
      })
    )
    expect(d.clusters).toHaveLength(0)
  })

  it("takes a fingerprint's version credit only when it is the same kind", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix" }),
        context: { filename: "Missing (Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Missing (Live at Wembley)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).not.toMatch(/Live at Wembley/i)
  })

  it("drops a source's other version when the file names the original", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Track", version: "Original Mix" }),
        context: { filename: "Track (Original Mix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Track (Radio Edit)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).not.toMatch(/Radio Edit/)
  })

  it("keeps a fingerprint's version credit of the same kind", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix" }),
        context: { filename: "Missing (Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Missing (Calibre Remix)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).toMatch(/Calibre Remix/)
  })
})

describe("versionParts", () => {
  it("finds a live version however the part names it", () => {
    expect(versionParts("Song (Recorded Live)").map((p) => p.text)).toEqual(["Recorded Live"])
    expect(versionParts("Song (1994 Live)").map((p) => p.text)).toEqual(["1994 Live"])
    expect(versionParts("Song (BBC Live)").map((p) => p.text)).toEqual(["BBC Live"])
    expect(versionParts("Song (Wembley Live)").map((p) => p.text)).toEqual(["Wembley Live"])
    expect(versionParts("Song (Live at Wembley)").map((p) => p.text)).toEqual(["Live at Wembley"])
    expect(versionParts("Song (Live, 1975)").map((p) => p.text)).toEqual(["Live, 1975"])
    expect(versionParts("Song (Recorded Live Version)").map((p) => p.text)).toEqual(["Recorded Live Version"])
  })

  it("leaves live the song is talking about alone", () => {
    expect(versionParts("Song (Where We Live)")).toEqual([])
    expect(versionParts("Song (The Way We Live)")).toEqual([])
    expect(versionParts("Song (I Live)")).toEqual([])
    expect(versionParts("Song (Let Me Live)")).toEqual([])
    expect(versionParts("Song (Let Us Live)")).toEqual([])
    expect(versionParts("Song (You Only Live Twice)")).toEqual([])
    expect(versionParts("Song (Long Live the King)")).toEqual([])
    expect(versionParts("Song (We All Live Here)")).toEqual([])
  })

  it("reads a live version where punctuation joins the words before it", () => {
    expect(versionParts("Song (Part I - Live)").map((p) => p.text)).toEqual(["Part I - Live"])
    expect(versionParts("Song (Pt. I, Live)").map((p) => p.text)).toEqual(["Pt. I, Live"])
    expect(versionParts("Song (Act I: Live)").map((p) => p.text)).toEqual(["Act I: Live"])
    expect(versionParts("Song (Part I - Live at Wembley)").map((p) => p.text)).toEqual(["Part I - Live at Wembley"])
  })

  // The live test is a positive one: a part is a live credit only when it has one of the shapes the
  // rule allows, and anything else is the song's own words.
  it("reads a live credit only in the shapes the rule allows", () => {
    // 1. The part is "live" or "live version", and nothing else.
    expect(versionParts("Song (Live)").map((p) => p.text)).toEqual(["Live"])
    expect(versionParts("Song (Live Version)").map((p) => p.text)).toEqual(["Live Version"])
    // 2. "live" leads where the recording happened.
    expect(versionParts("Song (Live at the Lyceum)").map((p) => p.text)).toEqual(["Live at the Lyceum"])
    expect(versionParts("Song (Live from Brixton)").map((p) => p.text)).toEqual(["Live from Brixton"])
    expect(versionParts("Song (Live @ Wembley)").map((p) => p.text)).toEqual(["Live @ Wembley"])
    expect(versionParts("Song (Live à Paris)").map((p) => p.text)).toEqual(["Live à Paris"])
    expect(versionParts("Song (Live a Paris)").map((p) => p.text)).toEqual(["Live a Paris"])
    // 3. "live in"/"live on" and then a word that starts with a capital or a digit.
    expect(versionParts("Song (Live in Concert)").map((p) => p.text)).toEqual(["Live in Concert"])
    expect(versionParts("Song (Live in Paris)").map((p) => p.text)).toEqual(["Live in Paris"])
    expect(versionParts("Song (Live on KEXP)").map((p) => p.text)).toEqual(["Live on KEXP"])
    expect(versionParts("Song (Live in 1994)").map((p) => p.text)).toEqual(["Live in 1994"])
    // 4. "live" then , - – : and then a digit or a capital.
    expect(versionParts("Song (Live, 1975)").map((p) => p.text)).toEqual(["Live, 1975"])
    expect(versionParts("Song (Live - Wembley 1994)").map((p) => p.text)).toEqual(["Live - Wembley 1994"])
    expect(versionParts("Song (Live: Wembley)").map((p) => p.text)).toEqual(["Live: Wembley"])
    // 5. One or two words and then "live", the part ending there (or with "version" after it).
    expect(versionParts("Song (Recorded Live)").map((p) => p.text)).toEqual(["Recorded Live"])
    expect(versionParts("Song (BBC Live)").map((p) => p.text)).toEqual(["BBC Live"])
    expect(versionParts("Song (1994 Live)").map((p) => p.text)).toEqual(["1994 Live"])
    expect(versionParts("Song (Wembley Live)").map((p) => p.text)).toEqual(["Wembley Live"])
    expect(versionParts("Song (Recorded Live Version)").map((p) => p.text)).toEqual(["Recorded Live Version"])
    // 6. A final "live" joined to what is before it by punctuation.
    expect(versionParts("Song (Part I - Live)").map((p) => p.text)).toEqual(["Part I - Live"])
    expect(versionParts("Song (Pt. I, Live)").map((p) => p.text)).toEqual(["Pt. I, Live"])
    expect(versionParts("Song (Act I: Live)").map((p) => p.text)).toEqual(["Act I: Live"])
    expect(versionParts("Song (Part I - Live at Wembley)").map((p) => p.text)).toEqual(["Part I - Live at Wembley"])
    // Anything that fits no shape is the song's own words, and so no version part.
    expect(versionParts("Song (Live On!)")).toEqual([])
    expect(versionParts("Song (Live On)")).toEqual([])
    expect(versionParts("Song (Live In)")).toEqual([])
    expect(versionParts("Song (Dreams Live On)")).toEqual([])
    expect(versionParts("Song (Let Love Live On)")).toEqual([])
    expect(versionParts("Song (Live & Let Die)")).toEqual([])
    expect(versionParts("Song (Live & Learn)")).toEqual([])
    expect(versionParts("Song (Live and Let Die)")).toEqual([])
    expect(versionParts("Song (Live, Baby, Live)")).toEqual([])
    expect(versionParts("Song (Live Baby Live)")).toEqual([])
    expect(versionParts("Song (Live and Let Live)")).toEqual([])
    expect(versionParts("Song (Live in the Moment)")).toEqual([])
    expect(versionParts("Song (Live In The Moment)")).toEqual([])
    expect(versionParts("Song (We All Live Here)")).toEqual([])
    expect(versionParts("Song (Long Live the King)")).toEqual([])
    expect(versionParts("Song (You Only Live Twice)")).toEqual([])
    expect(versionParts("Song (Where We Live)")).toEqual([])
    expect(versionParts("Song (Let Me Live)")).toEqual([])
    expect(versionParts("Song (Part I Live at Wembley)")).toEqual([])
  })

  it("reads a re-issue that also names the recording it is", () => {
    // "original" and "mix" are generic words and "2011 remastered" is a re-issue, so the words on
    // their own say nothing - but the part still says which recording this is.
    expect(versionParts("Missing - Original Mix, 2011 Remastered Version").map((p) => p.text)).toEqual(["Original Mix, 2011 Remastered Version"])
    expect(versionParts("Missing (Original Mix, 2011 Remastered Version)").map((p) => p.text)).toEqual(["Original Mix, 2011 Remastered Version"])
    // A part that only says it was re-issued names no version.
    expect(versionParts("Missing (2017 Remastered Version)")).toEqual([])
    expect(versionParts("Missing - 2011 Remastered Version")).toEqual([])
    expect(versionParts("Missing (2024 Remaster)")).toEqual([])
  })
})

describe("versionKinds and sameKindAs", () => {
  it("names the kinds of version a text says", () => {
    expect([...versionKinds("Remix")].sort()).toEqual(["remix"].sort())
    expect([...versionKinds("Calibre Remix")].sort()).toEqual(["remix"].sort())
    expect([...versionKinds("Mix")].sort()).toEqual(["mix"].sort())
    expect([...versionKinds("Mixes")].sort()).toEqual(["mix"].sort())
    expect([...versionKinds("Original Mix")].sort()).toEqual(["mix", "original"].sort())
    expect([...versionKinds("Original Version")].sort()).toEqual(["original"].sort())
    expect([...versionKinds("Live Mix")].sort()).toEqual(["live", "mix"].sort())
    expect([...versionKinds("Live at Wembley")].sort()).toEqual(["live"].sort())
    expect([...versionKinds("Calibre Re-Edit Dubplate VIP")].sort()).toEqual(["dub", "reedit", "vip"].sort())
  })

  it("agrees only when every part names exactly the same kinds", () => {
    expect(sameKindAs("Remix", "Missing (Calibre Remix)")).toBe(true)
    expect(sameKindAs("Remix", "Missing (Original Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Radio Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Live Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Instrumental Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Calibre Remix Edit)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Original Mix, 2011 Remastered Version)")).toBe(false)
    expect(sameKindAs("Edit", "Missing (Live Edit)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Live at Wembley)")).toBe(false)
    expect(sameKindAs("Remix", "Missing")).toBe(false)
    expect(sameKindAs("Version", "Missing (Calibre Remix)")).toBe(false)
  })
})
