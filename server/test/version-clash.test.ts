// The version a file names and the version a source's title names mustn't both end up in one
// file name. Decision does have `version` (shared/types.ts), and a CandidateCluster's
// representative is exposed as its `title`, so that is what's checked below.
import { describe, expect, it } from "vitest"
import type { AiParse, Candidate } from "../../shared/types"
import { scoreTrack, type ScoreInput } from "../core/confidence"
import { versionMatch, versionParts } from "../core/normalize"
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
  const filename = "4hero - Hold It Down - 04 - Hold It Down (Osunlade's Diaspora remix).mp3"
  return input({
    heuristic: parseFilename(filename),
    ai: ai({ artists: ["4hero"], title: "Hold It Down", version: "Osunlade's Diaspora Remix", confidence: 0.9 }),
    context: { filename, folders: [], preferOwnRelease: true },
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
    // Changed on purpose (spec item 7): a file whose version is only generic words names nobody,
    // so a source naming a remixer the file never names is a "named", not a "none".
    expect(versionMatch("Remix", "Hold It Down (Kaidi Tatham remix)")).toBe("named")
    expect(versionMatch("VIP", "Shake Ur Body (VIP)")).toBe("same")
  })

  it("needs the very same words, however they are ordered", () => {
    expect(versionMatch("Kaidi Tatham", "Hold It Down (Tatham Kaidi Remix)")).toBe("same")
    expect(versionMatch("Radio Edit", "Hold It Down (Extended Radio Edit)")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Osunlade Diaspora Mix)")).toBe("same")
  })

  it("counts single-letter and digit words", () => {
    expect(versionMatch("A Remix", "Hold It Down (A Remix)")).toBe("same")
    expect(versionMatch("B2 Mix", "Hold It Down (B2 Mix)")).toBe("same")
    expect(versionMatch("B2 Mix", "Hold It Down (B2 Dubplate)")).toBe("other")
    // Changed with rule 1: "a" is a word of its own now, so the file names "a" where the source
    // names "special a" - a clash, not a "named".
    expect(versionMatch("A Remix", "Hold It Down (Special A Remix)")).toBe("other")
  })

  // 8. A cappella is one word, however it is written.
  it("takes every spelling of a cappella as the same word", () => {
    expect(versionMatch("A Cappella", "Hold It Down (A-Cappella)")).toBe("same")
    expect(versionMatch("acappella", "Hold It Down (A Cappella)")).toBe("same")
    expect(versionMatch("A Cappella", "Hold It Down - Acappella")).toBe("same")
    expect(versionMatch("A Cappella", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
  })

  // 1. The one-"p" spelling is the same word, and a version part, however it is written.
  it("takes the one-p spelling of a cappella as a version part and as the same word", () => {
    expect(versionParts("Hold It Down (Acapella)")).toHaveLength(1)
    expect(versionParts("Hold It Down (Acapella) (Kaidi Tatham Remix)")).toHaveLength(2)
    expect(versionMatch("A Cappella", "Hold It Down (Acapella)")).toBe("same")
    expect(versionMatch("Acapella", "Hold It Down (A Cappella)")).toBe("same")
    expect(versionMatch("acappella", "Hold It Down (a-cappella)")).toBe("same")
    expect(versionMatch("Acapella", "Hold It Down - Acapella")).toBe("same")
    expect(versionMatch("Acapella", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
  })

  it("keeps an original's own", () => {
    expect(versionMatch("Original Mix", "Hold It Down (Original Mix)")).toBe("same")
    expect(versionMatch("Original Version", "Hold It Down (Original Mix)")).toBe("same")
    expect(versionMatch("Original", "Hold It Down (Dubplate)")).toBe("other")
    expect(versionMatch("Original Mix", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
    expect(versionMatch("Original Mix", "Hold It Down")).toBe("none")
  })

  it("reads a trailing dash-separated version", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down - Kaidi Tatham Remix")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down - Osunlade's Diaspora Remix")).toBe("same")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down - Live")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down - Extended")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down - 2003 Remaster")).toBe("none")
  })

  // A dashed version with a bracket after it: the dash is read too, so the bracket's words no
  // longer stand in for the version the file names.
  it("reads a dashed version a trailing bracket follows", () => {
    expect(versionMatch("Radio Edit", "Around the World - Kaidi Tatham Remix (Radio Edit)")).toBe("other")
    expect(versionMatch("Kaidi Tatham Remix - Radio Edit", "Hold It Down - Kaidi Tatham Remix (Radio Edit)")).toBe("same")
  })

  it("reads nested brackets as one part", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Kaidi Tatham Remix [2024 Remaster])")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Osunlade's Diaspora Remix [2024 Remaster])")).toBe("same")
  })

  it("says the source names a version the file never names", () => {
    expect(versionMatch("Remix", "Hold It Down (Kaidi Tatham Remix)")).toBe("named")
    expect(versionMatch("Mix", "Hold It Down (Kaidi Tatham Remix)")).toBe("named")
    expect(versionMatch("Remix", "Hold It Down")).toBe("none")
    expect(versionMatch("Remix", "Hold It Down (feat. Ursula Rucker)")).toBe("none")
  })

  it("doesn't mistake a longer word that starts with a version word for a version", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Deluxe Edition)")).toBe("none")
    expect(versionMatch("VIP", "Shake Ur Body (Dubplate)")).toBe("other")
  })

  // 1. Nested round brackets, like the square ones: one part, not two.
  it("reads one level of round nesting as a single part", () => {
    expect(versionMatch("Kaidi Tatham", "Hold It Down (Kaidi Tatham Remix (2024 Remaster))")).toBe("same")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Kaidi Tatham Remix (Kaidi Tatham Remix))")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Remix (Radio Edit))")).toBe("other")
    // Changed with rule 1: "edit" is a word of its own now, so the part names a version the file
    // never names - a clash, not a "none".
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Remix (Edit))")).toBe("other")
  })

  // 2. "Original" counts only where the file's version has no other words.
  it("takes a version with words of its own as a named one, not an original", () => {
    expect(versionMatch("Original Sin Remix", "Hold It Down (Original Sin Remix)")).toBe("same")
    expect(versionMatch("Original Sin Remix", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
    // An Original Mix is not any remix, so it is another version, not "none".
    expect(versionMatch("Original Sin Remix", "Hold It Down (Original Mix)")).toBe("other")
    // The rule the file's own words make plain, unchanged.
    expect(versionMatch("Original", "Hold It Down (Dubplate)")).toBe("other")
    expect(versionMatch("Original Mix", "Hold It Down (Original Mix)")).toBe("same")
  })

  // 4. Original mixes: a part is the original only when nothing but generic words is left.
  it("takes a source naming the original as another version from a file that names one", () => {
    // (a) The part has a word of its own, so it is a named version, not the original.
    expect(versionMatch("Original Mix", "Hold It Down (Original Sin Remix)")).toBe("other")
    // (b) A file that names its version is not the source's original.
    expect(versionMatch("Osunlade's Diaspora Remix", "Track (Original Mix)")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Track (Original Version)")).toBe("other")
    // What is still the original, and what is still no clash.
    expect(versionMatch("Original Mix", "Hold It Down (Original Mix)")).toBe("same")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Remix)")).toBe("none")
  })

  // 3. A file whose version says only a generic word, against a source naming the original.
  it("takes a source naming the original as another version from a file naming only a generic word", () => {
    expect(versionMatch("Remix", "Hold It Down (Original)")).toBe("other")
    expect(versionMatch("Remix", "Hold It Down (Original Mix)")).toBe("other")
    expect(versionMatch("Mix", "Hold It Down (Original Version)")).toBe("other")
    // What the file itself says still stands.
    expect(versionMatch("Original Mix", "Hold It Down (Original Mix)")).toBe("same")
    expect(versionMatch("Remix", "Hold It Down")).toBe("none")
  })

  // 3. Letters and digits of every script count; a year only drops out of a remaster part.
  it("keeps words of every script apart, and only drops a year in a remaster", () => {
    expect(versionMatch("田中 Remix", "Hold It Down (田中 Remix)")).toBe("same")
    expect(versionMatch("田中 Remix", "Hold It Down (佐藤 Remix)")).toBe("other")
    expect(versionMatch("1999 Mix", "Hold It Down (1999 Mix)")).toBe("same")
    expect(versionMatch("1999 Mix", "Hold It Down (2024 Mix)")).toBe("other")
    expect(versionMatch("Todd Terry 2024 Remix", "Hold It Down (Todd Terry 2024 Remix)")).toBe("same")
    expect(versionMatch("Todd Terry", "Hold It Down (Todd Terry Remix [2024 Remaster])")).toBe("same")
  })

  // 4. "by" is a word every version shares.
  it("takes 'by' as a word that never tells one version from another", () => {
    expect(versionMatch("Remix by Todd Terry", "Hold It Down (Todd Terry Remix)")).toBe("same")
    expect(versionMatch("Todd Terry Remix", "Hold It Down (Remix by Todd Terry)")).toBe("same")
    expect(versionMatch("Remix by Todd Terry", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
  })

  // 3. "Remixed" and "mixed" are generic words like "remix": they never tell one version from
  // another, however they are written - and they still make a part a version part. "Edit" and
  // "edited" are words of their own now (rule 1), so they tell versions apart too.
  it("takes 'remixed' and 'mixed' as generic, and 'edit'/'edited' as words of their own", () => {
    expect(versionMatch("Remixed by Osunlade", "Hold It Down (Osunlade Remix)")).toBe("same")
    expect(versionMatch("Osunlade Remix", "Hold It Down (Remixed by Osunlade)")).toBe("same")
    expect(versionMatch("Osunlade Mix", "Hold It Down (Mixed by Osunlade)")).toBe("same")
    // Changed with rule 1: "edit" is not "edited", and neither of them is a "mix".
    expect(versionMatch("Osunlade Edit", "Hold It Down (Edited by Osunlade)")).toBe("other")
    expect(versionMatch("Remixed by Osunlade", "Hold It Down (Kaidi Tatham Remix)")).toBe("other")
  })

  // 5. A candidate's parts are weighed together, as their union.
  it("compares the file's words with the union of all the candidate's version parts", () => {
    expect(versionMatch("Todd Terry Remix", "Track (Todd Terry Remix) (Instrumental)")).toBe("other")
    expect(versionMatch("Todd Terry", "Track (Todd Terry Remix) [2024 Remaster]")).toBe("same")
    expect(versionMatch("Todd Terry Remix", "Track [2024 Remaster] (Todd Terry Remix)")).toBe("same")
    expect(versionMatch("Kaidi Tatham", "Track (Kaidi Tatham Remix) (Tatham Kaidi Dubplate)")).toBe("other")
  })

  // 6. Parts that together say only "a remix" name nobody - not a clash.
  it("says nothing when the candidate's parts together have no words", () => {
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Remix)")).toBe("none")
    // Changed with rule 1: "(Edit)" names a version now, so it is a clash, not a "none".
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Remix) (Edit)")).toBe("other")
    expect(versionMatch("Osunlade's Diaspora Remix", "Hold It Down (Mix)")).toBe("none")
    // A file whose version is only generic words keeps its answer: a source naming a remixer
    // is "named", and one naming nobody is "same".
    expect(versionMatch("Remix", "Hold It Down (Kaidi Tatham Remix)")).toBe("named")
    expect(versionMatch("Remix", "Hold It Down (Remix)")).toBe("same")
  })

  // 10. A letter is a word of its own now, and so are an edit and an edited.
  it("takes a letter, an edit and an edited as words that tell one version from another", () => {
    expect(versionMatch("Mix A", "Hold It Down (Mix B)")).toBe("other")
    expect(versionMatch("Mix A", "Hold It Down (A Mix)")).toBe("same")
    expect(versionMatch("Club Edit", "Hold It Down (Club Mix)")).toBe("other")
    expect(versionMatch("Club Edit", "Hold It Down (Club Edited)")).toBe("other")
    expect(versionMatch("Radio Edit", "Hold It Down (Radio Edit)")).toBe("same")
  })

  // 11. "(Original)" and "(Acoustic)" say what kind of recording it is: version parts.
  it("takes '(Original)' and '(Acoustic)' as version parts", () => {
    expect(versionParts("Hold It Down (Original)")).toEqual([{ text: "Original", start: 13, end: 23 }])
    expect(versionParts("Hold It Down (Acoustic)")).toEqual([{ text: "Acoustic", start: 13, end: 23 }])
    expect(versionMatch("Original", "Hold It Down (Acoustic)")).toBe("other")
    expect(versionMatch("Acoustic", "Hold It Down (Original)")).toBe("other")
    expect(versionMatch("Acoustic", "Hold It Down (Acoustic)")).toBe("same")
  })

  // 3. A dotted initial is one word, however it is written.
  it("takes a dotted initial as one word", () => {
    expect(versionMatch("DJ Sneak Remix", "Afterglow (D.J. Sneak Remix)")).toBe("same")
  })

  // 4. A part that says this is the original, and something of its own besides, is not a remix.
  it("takes '(Original Vocal Mix)' apart from '(Vocal Remix)'", () => {
    expect(versionMatch("Original Vocal Mix", "Afterglow (Vocal Remix)")).toBe("other")
    expect(versionMatch("Original Vocal Mix", "Afterglow (Original Vocal Mix)")).toBe("same")
  })

  // A re-issue is not a version: it says a recording was re-issued, nothing about which one this is.
  it("says nothing when either side only says the recording was re-issued", () => {
    expect(versionMatch("2017 Remaster", "Good Life (Remix)")).toBe("none")
    expect(versionMatch("Original Mix", "Good Life (2017 Remastered Version)")).toBe("none")
    expect(versionMatch("Original Mix", "Good Life (Original Mix) (2017 Remaster)")).toBe("same")
    // A dashed re-issue names no version either.
    expect(versionMatch("Original Version", "Bohemian Rhapsody - 2011 Remastered Version")).toBe("none")
  })

  // "re-edit" and "re edit" are the same word as "reedit".
  it("takes 're-edit', 're edit' and 'reedit' as the same word", () => {
    expect(versionMatch("Danny Krivit Re-Edit", "Love Is the Message (Danny Krivit Reedit)")).toBe("same")
    expect(versionMatch("Danny Krivit Re-Edit", "Love Is the Message (Danny Krivit Re-Edit)")).toBe("same")
    expect(versionMatch("Danny Krivit Re-Edit", "Love Is the Message (Danny Krivit Re Edit)")).toBe("same")
    expect(versionMatch("Danny Krivit Re-Edit", "Love Is the Message (Kaidi Tatham Remix)")).toBe("other")
  })

  // A file whose version is only the word "live" is this file's own when a part says "live" and no
  // other version word, and another version when that part says more than that.
  it("takes a part that says only 'live' as the file's own version", () => {
    expect(versionMatch("Live", "No Woman, No Cry (Live at the Lyceum)")).toBe("same")
    expect(versionMatch("Live", "No Woman, No Cry (Live, 1975)")).toBe("same")
    expect(versionMatch("Live", "X (Live Dub)")).toBe("other")
    expect(versionMatch("Live", "X (Kaidi Tatham Remix)")).toBe("other")
    // A generic "version" says nothing a live recording doesn't already say.
    expect(versionMatch("Live Version", "About a Girl (Live Version)")).toBe("same")
  })
})

describe("versionParts", () => {
  it("gives a bracketed part's text and where the whole part sits", () => {
    const title = "Hold It Down (Kaidi Tatham Remix)"
    expect(versionParts(title)).toEqual([{ text: "Kaidi Tatham Remix", start: 13, end: 33 }])
    expect(title.slice(13, 33)).toBe("(Kaidi Tatham Remix)")
  })

  it("reads nested brackets as one part", () => {
    const title = "Hold It Down (Kaidi Tatham Remix [2024 Remaster])"
    expect(versionParts(title)).toEqual([{ text: "Kaidi Tatham Remix [2024 Remaster]", start: 13, end: 49 }])
    expect(title.slice(13, 49)).toBe("(Kaidi Tatham Remix [2024 Remaster])")
  })

  it("reads nested round brackets as one part", () => {
    const title = "Hold It Down (Kaidi Tatham Remix (2024 Remaster))"
    expect(versionParts(title)).toEqual([{ text: "Kaidi Tatham Remix (2024 Remaster)", start: 13, end: 49 }])
    expect(title.slice(13, 49)).toBe("(Kaidi Tatham Remix (2024 Remaster))")
    expect(versionParts("Hold It Down (Remix (Radio Edit))")).toEqual([{ text: "Remix (Radio Edit)", start: 13, end: 33 }])
  })

  // "(Where We Live)" is the song's own words: only a part that leads with "live" is a version.
  it("leaves out a part that only says the song's own words", () => {
    expect(versionParts("Home (Where We Live) (Radio Edit)")).toHaveLength(1)
    expect(versionParts("Home (Where We Live) (Radio Edit)")[0]?.text).toBe("Radio Edit")
    // A part that leads with "live" is a version, however much else it says.
    expect(versionParts("No Woman, No Cry (Live at Wembley)")).toHaveLength(1)
  })

  it("gives a trailing dash part, brackets and \" - \" and all", () => {
    const title = "Hold It Down - Kaidi Tatham Remix"
    expect(versionParts(title)).toEqual([{ text: "Kaidi Tatham Remix", start: 12, end: 33 }])
    expect(title.slice(12, 33)).toBe(" - Kaidi Tatham Remix")
  })

  // Only the text after the *last* " - " is a version part, however many dashes a title has.
  it("reads only the last dash part of a title with several dashes", () => {
    const title = "Love Is the Message - The Love I Lost - Danny Krivit Edit"
    expect(versionParts(title)).toHaveLength(1)
    expect(versionParts(title)).toEqual([{ text: "Danny Krivit Edit", start: 37, end: 57 }])
    expect(title.slice(37, 57)).toBe(" - Danny Krivit Edit")
    expect(versionMatch("Danny Krivit Edit", title)).toBe("same")
    expect(versionMatch("Kaidi Tatham Edit", title)).toBe("other")
  })

  // 9. A trailing remaster/year bracket doesn't hide the " - X Remix" part before it.
  it("reads the dash version a re-issue bracket follows", () => {
    const title = "Hold It Down - Kaidi Tatham Remix (2024 Remaster)"
    expect(versionParts(title)).toEqual([{ text: "Kaidi Tatham Remix", start: 12, end: 33 }])
    expect(title.slice(12, 33)).toBe(" - Kaidi Tatham Remix")
    expect(versionParts("Hold It Down - Kaidi Tatham Remix [2024 Remaster]")).toEqual([{ text: "Kaidi Tatham Remix", start: 12, end: 33 }])
    expect(versionMatch("Kaidi Tatham", title)).toBe("same")
    expect(versionMatch("Osunlade's Diaspora Remix", title)).toBe("other")
  })

  it("leaves out a part that isn't a version", () => {
    expect(versionParts("Hold It Down")).toEqual([])
    expect(versionParts("Hold It Down (feat. Ursula Rucker)")).toEqual([])
    expect(versionParts("Hold It Down - 2003 Remaster")).toEqual([])
    expect(versionParts("Bohemian Rhapsody - 2011 Remastered Version")).toEqual([])
  })

  // 2. "original" makes a part a version part only where the whole part is an original label.
  it("takes a part for its 'original' only when the part is only an original label", () => {
    expect(versionParts("Hold It Down (Original)")).toEqual([{ text: "Original", start: 13, end: 23 }])
    expect(versionParts("Hold It Down (Original Mix)")).toHaveLength(1)
    expect(versionParts("Hold It Down (Original Version)")).toHaveLength(1)
    expect(versionParts("Hold It Down - Original")).toHaveLength(1)
    expect(versionParts("Hold It Down (From the Original Motion Picture Soundtrack)")).toEqual([])
    expect(versionParts("Hold It Down (Original Soundtrack)")).toEqual([])
    expect(versionMatch("Remix", "Hold It Down (From the Original Motion Picture Soundtrack)")).toBe("none")
  })

  // 12. A bracket at the very start of a title is the title's own, never a version part.
  it("takes a bracket at the very start of a title as the title's own", () => {
    expect(versionParts("(Can't Live Without Your) Love and Affection")).toEqual([])
    expect(versionParts("(Kaidi Tatham Remix) Hold It Down")).toEqual([])
    expect(versionMatch("Kaidi Tatham", "(Kaidi Tatham Remix) Hold It Down")).toBe("none")
    // Past that bracket the title reads as it always has.
    expect(versionParts("Hold It Down (Kaidi Tatham Remix)")).toHaveLength(1)
  })

  // 13. A trailing featuring credit says nothing about the version: it must not hide the
  // " - X Remix" part in front of it.
  it("reads the dash version a trailing featuring credit follows", () => {
    const title = "Track - Osunlade Remix (feat. Ursula Rucker)"
    expect(versionParts(title)).toEqual([{ text: "Osunlade Remix", start: 5, end: 22 }])
    expect(title.slice(5, 22)).toBe(" - Osunlade Remix")
    expect(versionMatch("Osunlade Remix", title)).toBe("same")
    expect(versionMatch("Kaidi Tatham", title)).toBe("other")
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

  it("doesn't give a file named for Osunlade a source title naming Kaidi Tatham", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("deezer", "4hero", "Hold It Down - Kaidi Tatham Remix"), cand("musicbrainz", "4hero", "Hold It Down")],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
  })

  it("doesn't let a source name a remixer the file never names", () => {
    const filename = "Hold It Down (Remix).mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        ai: ai({ artists: ["4hero"], title: "Hold It Down", version: "Remix" }),
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham Remix)")],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
  })

  // A version is only acted on when the file brackets it: a word the parser read out of the name
  // ("Live Up", the artist "Live") must not let a source's live recording rename the file.
  it("leaves a title alone when the name only has the word 'Live' in it", () => {
    const filename = "Bob Marley - Live Up.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        tags: { artist: "Bob Marley", title: "Live Up" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "Bob Marley", "Live Up"), cand("deezer", "Bob Marley", "Live Up - Live")],
      })
    )
    expect(d.title).toBe("Live Up")
    expect(d.version ?? "").not.toMatch(/live.*live/i)
  })

  it("doesn't take the whole title as saying 'Live' when the tags say 'Live Up (2001 Remaster)'", () => {
    const filename = "Bob Marley - Live Up.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        tags: { title: "Live Up (2001 Remaster)" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "Bob Marley", "Live Up"), cand("deezer", "Bob Marley", "Live Up (Live)")],
      })
    )
    expect(d.title).not.toMatch(/\(live\)/i)
  })

  it("doesn't take a track-numbered name as saying 'Live'", () => {
    const filename = "01. Live Up.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        tags: { artist: "Bob Marley", title: "Live Up" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "Bob Marley", "Live Up"), cand("deezer", "Bob Marley", "Live Up (Live)")],
      })
    )
    expect(d.title).not.toMatch(/\(live\)/i)
  })

  it("leaves a title alone when the artist is 'Live'", () => {
    const filename = "Live - Lightning Crashes.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        tags: { artist: "Live", title: "Lightning Crashes" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "Live", "Lightning Crashes"), cand("deezer", "Live", "Lightning Crashes (Live)")],
      })
    )
    expect(d.title).toBe("Lightning Crashes")
    expect(d.version ?? "").not.toMatch(/live.*live/i)
  })

  it("cuts a source's nested version part before it becomes the file's name", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham Remix [2024 Remaster])"), cand("deezer", "4hero", "Hold It Down")],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
  })

  it("cuts a source's round-nested version part too", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("musicbrainz", "4hero", "Hold It Down (Kaidi Tatham Remix (2024 Remaster))"), cand("deezer", "4hero", "Hold It Down")],
      })
    )
    expect(d.title).not.toMatch(/kaidi/i)
  })

  // Changed with the owner's rule: the audio no longer wins the name. A fingerprint naming another
  // version leaves the file's own version alone, and the clash still keeps it out of "matched".
  it("keeps the file's own version when an audio fingerprint names another one", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95 })],
      })
    )
    expect(d.status).not.toBe("matched")
    expect(d.warnings.some((w) => w.includes("file's name says"))).toBe(true)
    const both = `${d.title} ${d.version ?? ""}`.toLowerCase()
    expect(both.includes("kaidi") && both.includes("osunlade")).toBe(false)
  })

  // The rule in full: with only an audio fingerprint naming another version, the name and the
  // version are the file's own, it is never "matched", and the clash is still said out loud.
  it("keeps the file's name and version when only an audio fingerprint names another one", () => {
    const d = scoreTrack(
      realFile({
        candidates: [cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95 })],
      })
    )
    const both = `${d.title} ${d.version ?? ""}`.toLowerCase()
    expect(both).toContain("osunlade")
    expect(both).not.toContain("kaidi")
    expect(d.status).not.toBe("matched")
    expect(d.warnings.some((w) => w.includes("file's name says"))).toBe(true)
  })

  // Any clashing hit that is pinned clears the file's version, whoever the first clash is.
  it("clears the file's version when any clashing hit among the heard hits is pinned", () => {
    const d = scoreTrack(
      realFile({
        candidates: [
          cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95 }),
          cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95, pinned: true }),
        ],
      })
    )
    expect(d.version).toBeUndefined()
    expect(d.status).not.toBe("matched")
    expect(d.warnings.some((w) => w.includes("file's name says"))).toBe(true)
  })

  // Changed with the owner's rule: the version kept is the file's own, not the audio's - so "osunlade"
  // is there and the audio's "kaidi" is not.
  it("doesn't give the file both the name's version and the audio's", () => {
    const d = scoreTrack(
      realFile({
        candidates: [
          cand("discogs", "4hero", "Hold It Down (Osunlade's Diaspora remix)", { album: "Hold It Down" }),
          cand("acoustid", "4hero", "Hold It Down (Kaidi Tatham remix)", { fingerprint: true, sourceScore: 0.95 }),
        ],
      })
    )
    expect(d.status).not.toBe("matched")
    expect(d.warnings.filter((w) => w.includes("file's name says")).length).toBe(1)
    const both = `${d.title} ${d.version ?? ""}`.toLowerCase()
    expect(both).toContain("osunlade")
    expect(both).not.toContain("kaidi")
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

  // "Liverpool" contains "live": the file says "Liverpool Remix", it does not say it is live.
  it("doesn't take a source's (Live) from a name whose 'live' is only inside 'Liverpool'", () => {
    const filename = "Live - Lightning Crashes.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        tags: { artist: "Live", title: "Lightning Crashes (Liverpool Remix)" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("musicbrainz", "Live", "Lightning Crashes"), cand("deezer", "Live", "Lightning Crashes (Live)")],
      })
    )
    expect(d.title).not.toMatch(/\(live\)/i)
  })

  // A version written as the name's last " - " segment is the file's own, whatever the sources say.
  it("keeps a dash-named version over a trusted source naming another remixer", () => {
    const filename = "4hero - Hold It Down - Kaidi Tatham Remix.mp3"
    const d = scoreTrack(
      input({
        heuristic: parseFilename(filename),
        ai: ai({ artists: ["4hero"], title: "Hold It Down", version: "Kaidi Tatham Remix" }),
        tags: { artist: "4hero", title: "Hold It Down" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [
          cand("musicbrainz", "4hero", "Hold It Down (Osunlade Remix)", { album: "Hold It Down" }),
          cand("deezer", "4hero", "Hold It Down (Kaidi Tatham Remix)"),
        ],
      })
    )
    expect(d.title).not.toMatch(/osunlade/i)
  })

  // 1. A number that is part of the version names a part of it, and stays.
  it("keeps a number that is part of the file's version", () => {
    const filename = "Afterglow (DJ Sneak Remix Part 2).mp3"
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["DJ Sneak"], title: "Afterglow", version: "DJ Sneak Remix Part 2" }),
        tags: { title: "Afterglow (DJ Sneak Remix Part 2)" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [
          cand("musicbrainz", "DJ Sneak", "Afterglow (DJ Sneak Remix Part 2)"),
          cand("deezer", "DJ Sneak", "Afterglow (DJ Sneak Remix)"),
        ],
      })
    )
    expect(d.title).toMatch(/part 2/i)
  })

  // 2. "(Where We Live)" is the song's own words, not a version the file never named.
  it("keeps the title's own words that only say where it lives", () => {
    const filename = "Home (Where We Live).mp3"
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Someone"], title: "Home (Where We Live)", version: "Remix" }),
        tags: { title: "Home (Where We Live)" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("acoustid", "Someone", "Home (Where We Live) (Remix)", { fingerprint: true, sourceScore: 0.95 })],
      })
    )
    expect(d.title).toMatch(/where we live/i)
  })

  // A file whose version names nobody ("Missing (Remix)") has no version of its own to argue with:
  // the audio's remixer is the only name of a version there is, so it stays in the title.
  it("keeps a fingerprint hit's remixer when the file's version names nobody", () => {
    const filename = "Missing (Remix).mp3"
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Someone"], title: "Missing", version: "Remix" }),
        tags: { title: "Missing" },
        context: { filename, folders: [], preferOwnRelease: true },
        candidates: [cand("acoustid", "Someone", "Missing (Todd Terry Remix)", { fingerprint: true, sourceScore: 0.95 })],
      })
    )
    expect(d.title).toContain("Todd Terry")
  })
})
