// String normalisation and fuzzy similarity used across the parser,
// confidence engine and source adapters.

const FEAT_RE = /\s*[([]?\b(?:feat\.?|ft\.?|featuring|w\/)\s+[^)\]]*[)\]]?/gi

/** Words we keep in a fixed case when title-casing. */
const FIXED_CASE = new Map(
  [
    "DJ", "MC", "UK", "USA", "VIP", "EP", "LP", "II", "III", "IV", "NYC", "BBC", "UKG", "DnB",
    "OG", "TV", "FM", "HQ", "JA", "KRS-One", "UB40", "A$AP", "JME", "SLK", "NSG", "RSD", "N.E.R.D",
    "D.O.D", "OT", "BBK", "SK", "AJ", "TQD", "BTA", "PJ",
  ].map((w) => [w.toLowerCase(), w])
)
const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "de", "di", "for", "in", "inna", "nor", "of", "on", "or", "the", "to", "vs", "vs.", "x", "feat.", "ft."])

export function stripDiacritics(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "")
}

export function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

/** Loose key used for matching: lowercase, no accents, no punctuation. */
export function normKey(s: string | undefined | null): string {
  if (!s) return ""
  return collapseSpaces(
    stripDiacritics(s)
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/\+/g, " and ")
      .replace(/['’`´]/g, "")
      .replace(/[^a-z0-9$]+/g, " ")
  )
}

/** Normalise an artist string for comparison. */
export function normArtist(s: string | undefined | null): string {
  if (!s) return ""
  let k = normKey(s.replace(FEAT_RE, " "))
  k = k.replace(/^the /, "")
  return k
}

const VERSION_WORDS =
  "original mix|radio edit|radio mix|extended mix|extended|remaster(?:ed)?(?: \\d{4})?|\\d{4} remaster(?:ed)?|album version|single version|explicit|clean|clean version|dirty|mono|stereo|bonus track|official (?:music )?video|official audio|lyric video|lyrics|audio|hq|hd"

/** Normalise a title: drops featuring credits and generic version tags. */
export function normTitle(s: string | undefined | null): string {
  if (!s) return ""
  let t = s.replace(FEAT_RE, " ")
  t = t.replace(new RegExp(`[([](?:${VERSION_WORDS})[)\\]]`, "gi"), " ")
  t = t.replace(new RegExp(`\\s-\\s(?:${VERSION_WORDS})$`, "gi"), " ")
  return normKey(t)
}

/** Title with *all* bracketed parts removed - the bare song name. */
export function bareTitle(s: string | undefined | null): string {
  if (!s) return ""
  return normTitle(s.replace(/[([][^)\]]*[)\]]/g, " "))
}

// ---------- versions ----------

/** A bracketed part of a title: "(Osunlade's Diaspora remix)", one level of nesting included,
 *  round or square: "(Kaidi Tatham Remix (2024 Remaster))" is still one part. */
const BRACKET_PART = /[([]((?:[^()[\]]|[([][^()[\]]{0,80}[)\]])*)[)\]]/g
/** A source's trailing " - <text>" version - only the *last* one: a title with several " - "s names
 *  one version, "Love Is the Message - The Love I Lost - Danny Krivit Edit". */
const TRAILING_DASH = /\s+-\s+((?:(?!\s+-\s+)[^()[\]]){0,80})$/
/** A bracket at the very end of a title: "(2024 Remaster)" or "(feat. Ursula Rucker)". */
const SILENT_TAIL = /\s*[([][^()[\]]*[)\]]\s*$/
/** A part that says what kind of recording it is, "original" apart: a remix, a VIP, a dub, an
 *  edit, an acoustic, a cappella… ("Dubplate" is its "dub"; a cappella counts however it is
 *  written - one "p" or two, and with or without a separator: "Acapella", "A Cappella"). */
const VERSION_WORD = /\b(?:remix(?:es|ed)?|mix(?:ed)?|rmx|version|edit(?:ed)?|dub(?:plate|s)?|vip|refix|bootleg|re-?edit|instrumental|live|extended|acoustic|a[\s_‐-―-]*capp?ella)\b/i
/** The same words, all of them in one text: a global copy of VERSION_WORD. */
const VERSION_WORDS_ALL = new RegExp(VERSION_WORD.source, "gi")
/** A part that says this is the original recording. */
const ORIGINAL = /\boriginal\b/i
/** A part that says it is a remix - what an "Original Vocal Mix" is not. */
const REMIX_WORD = /\b(?:remix(?:es|ed)?|rmx)\b/i
/** The whole part is an original label and nothing more: "Original", "Original Mix",
 *  "Original Version". A part that only mentions the original in passing - "(From the Original
 *  Motion Picture Soundtrack)" - says where the recording came from, not what kind it is. */
const ORIGINAL_LABEL = /^(?:the\s+)?original(?:\s+(?:mix|version))?$/i
/** A part that's only a featuring credit, however it's written: "(feat. Ursula Rucker)". */
const FEAT_CREDIT = /^\s*(?:feat\.?|ft\.?|featuring|w\/)\b/i
/** Words every version shares: they never tell one version from another. A letter, an edit and an
 *  edited are words of their own now, so they do tell versions apart: "Mix A" is not "Mix B",
 *  and "Club Edit" is not "Club Mix". */
const GENERIC_WORDS = new Set(["remix", "remixed", "mix", "mixed", "rmx", "version", "original", "the", "and", "by", "vs"])
/** "A cappella" is one word however it is written: "A Cappella", "Acapella", "a-cappella". */
const ACPELLA = /\ba[\s_‐-―-]*capp?ella\b/gi
/** A dotted initial - "D.J.", "K.R.S." - is one word, not its letters apart. */
const DOTTED_INITIAL = /\b(?:\p{L}\.){1,}/gu
/** Words that only say a recording was re-issued, not which version of it this is. */
const REISSUE_WORDS = new Set(["remaster", "remastered"])
/** Words that lead into a verb rather than naming a version: when one of these sits right before
 *  "live" and only whitespace joins them, "live" is the song's own words - "(Where We Live)",
 *  "(I Live)", "(Let Me Live)" - and not a version. A lead-in word joined to "live" by
 *  punctuation is no lead-in at all: "(Part I - Live)", "(Pt. I, Live)" and "(Act I: Live)" are
 *  live versions. Compared after "'" and "’" go, so "can't" is "cant" and "you'll" is "youll". */
const SONG_WORDS_LIVE = new Set([
  "i", "we", "you", "they", "he", "she", "it", "to", "will", "would", "can", "could", "must",
  "should", "shall", "may", "might", "let", "gotta", "wanna", "gonna", "ill", "well", "youll",
  "theyll", "never", "still", "just", "really", "always", "cant", "wont", "dont", "lets",
  "me", "us", "him", "her", "them", "em", "only", "long",
])
/** A part that says a recording was re-issued, however it is written. */
const REMASTER = /\bremaster(?:ed)?\b/i
/** A four digit year, as a re-issue wears one. */
const YEAR = /^\d{4}$/

/** A text's words the way versions are weighed: lower case, no accents, no "'s", no generic
 *  words, and letters and digits of every script kept - so "田中 Remix" is not "佐藤 Remix".
 *  A four digit year only drops out of a part that says remaster: "1999 Mix" is a version,
 *  "2024 Remaster" is not. Single letter and digit words otherwise do count - and a dotted
 *  initial is one of them: "D.J." is "DJ", not "D" and "J". */
function versionWords(text: string): string[] {
  const reissue = REMASTER.test(text)
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]s/g, "")
    .replace(ACPELLA, "acapella")
    .replace(DOTTED_INITIAL, (initials) => initials.replace(/\./g, ""))
    // "Re-edit" and "re edit" are the same word as "reedit".
    .replace(/\bre[\s-]edit\b/gi, "reedit")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !GENERIC_WORDS.has(w) && (!reissue || (!REISSUE_WORDS.has(w) && !YEAR.test(w))))
}

/** Whether a version names nobody: no words of its own once the generic ones go ("Remix", "Mix",
 *  or nothing at all). "Original" is not one of them: it names *the* original, which is a version
 *  of its own, and so a clash with "Radio Edit". Such a version says which kind of recording this
 *  is and no more, so it is no clash with a source that names one of the same kind - the source's
 *  name is all there is to go on. */
export function namesNobody(version: string | undefined | null): boolean {
  const text = version ?? ""
  if (ORIGINAL.test(text)) return false
  return versionWords(text).length === 0
}

/** "A Cappella" however ACPELLA spells it, matched without the state of a global regex. */
const ACPELLA_TEST = new RegExp(ACPELLA.source, "i")

/** Each kind of version a text may name, matched however it is written. "version" names no kind,
 *  and a bare "mix" is a kind of its own: "Remix" and "Mix" are different versions. */
const KIND_MATCHES: [string, RegExp][] = [
  ["reedit", /\bre[\s_-]?edit(?:ed)?\b/i],
  ["edit", /(?<!\bre[\s_-]?)\bedit(?:ed)?\b/i],
  // \b alone keeps "remix" out of the "mix" kind - there is no boundary inside it.
  ["remix", /\b(?:remix(?:es|ed)?|rmx)\b/i],
  ["mix", /\bmix(?:es|ed)?\b/i],
  ["original", ORIGINAL],
  ["dub", /\bdub(?:plate|s)?\b/i],
  ["vip", /\bvip\b/i],
  ["refix", /\brefix\b/i],
  ["bootleg", /\bbootleg\b/i],
  ["instrumental", /\binstrumental\b/i],
  ["live", /\blive\b/i],
  ["extended", /\bextended\b/i],
  ["acoustic", /\bacoustic\b/i],
  ["acapella", ACPELLA_TEST],
]

/** The kinds of version a text names: remix (remix, remixes, remixed, rmx) and mix (mix, mixes,
 *  mixed) each a kind of their own, original, edit (edited), reedit (re-edit, re edit, reedit),
 *  dub (dubs, dubplate), vip, refix, bootleg, instrumental, live, extended, acoustic, acapella
 *  (every spelling ACPELLA matches). "version" names no kind. */
export function versionKinds(text: string | undefined | null): Set<string> {
  const kinds = new Set<string>()
  const t = text ?? ""
  for (const [kind, re] of KIND_MATCHES) if (re.test(t)) kinds.add(kind)
  return kinds
}

/** Whether named names at least one kind and every version part of title names exactly the same
 *  kinds - no more and no fewer: "Remix" agrees with "Calibre Remix" but not with "Original Mix",
 *  "Radio Mix", "Live Mix", "Instrumental Mix", "Calibre Remix Edit" or a live one. */
export function sameKindAs(named: string | undefined | null, title: string | undefined | null): boolean {
  const have = versionKinds(named)
  if (!have.size) return false
  const parts = versionParts(title)
  if (!parts.length) return false
  return parts.every((p) => sameWords([...have], [...versionKinds(p.text)]))
}

export interface TitleVersionPart {
  text: string
  /** where the whole part sits in the title, its brackets or its " - " included */
  start: number
  /** one past the last character of the whole part, so title.slice(start, end) is the part */
  end: number
}

/** Whether a letter or a digit is left once the bracketed parts in what follows are taken out:
 *  real title text after a bracket at the very start, which then makes that bracket the title's own. */
function titleTextFollows(s: string, from: number): boolean {
  return /[\p{L}\p{N}]/u.test(s.slice(from).replace(BRACKET_PART, " "))
}

/**
 * Every version part a title names: the bracketed ones (one level of nesting included)
 * and a source's trailing " - <text>". start/end cover the whole part, brackets and
 * " - " and all, so a caller can cut the part back out of the title. A bracket at the very
 * start of a title is the title's own, unless only other bracketed parts follow it, and then
 * the whole title is a version part; a bracket whose only version word is "live" and which says it
 * in the song's own words ("(Where We Live)", "(I Live)") is not a version part; a bracket at
 * the very end that says nothing about the version - a re-issue, or a featuring credit - never
 * hides the part in front of it. Brackets at the very end that do name a version of their own
 * cannot hide a dashed version in front of them either - where the dash alone named nothing, both
 * parts are named.
 */
export function versionParts(title: string | undefined | null): TitleVersionPart[] {
  const s = title ?? ""
  const out: TitleVersionPart[] = []
  for (const m of s.matchAll(BRACKET_PART)) {
    // A bracket at the very start of a title is part of the title itself, not a version part -
    // unless nothing but other bracketed parts follows it: "(Kaidi Tatham Remix)" is one.
    if (m.index === 0 && titleTextFollows(s, m.index + m[0].length)) continue
    // A part that only says the recording was re-issued names no version: "(2017 Remastered
    // Version)" is not a version part, it says where the recording came from.
    if (reissueOnly(m[1])) continue
    // A part whose only version word is "live" and whose word before it is one that leads into a
    // verb is the song's own words, not a version: "(Where We Live)", "(The Way We Live)" and "(I
    // Live)" are no version, while "(Live)", "(Live at Wembley)", "(Recorded Live)", "(1994 Live)",
    // "(BBC Live)" and "(Wembley Live)" are.
    if (onlyLiveWords(m[1]) && songWordsLive(m[1])) continue
    if (isVersionPart(m[1])) out.push({ text: m[1], start: m.index, end: m.index + m[0].length })
  }
  // Only trailing characters are cut, so the offsets still point into the title as given.
  const dash = TRAILING_DASH.exec(cutSilentTail(s))
  if (dash && isVersionPart(dash[1]) && !reissueOnly(dash[1])) out.push({ text: dash[1], start: dash.index, end: dash.index + dash[0].length })
  // The dash named nothing - a bracket after it stopped TRAILING_DASH reaching it. Cut every
  // trailing bracket part off the end and read the dash on what is left: "Around the World -
  // Kaidi Tatham Remix (Radio Edit)" names "Kaidi Tatham Remix" as well as "Radio Edit".
  else {
    const rest = cutTrailingBrackets(s)
    if (rest !== s) {
      const behind = TRAILING_DASH.exec(rest)
      if (behind && isVersionPart(behind[1]) && !reissueOnly(behind[1])) out.push({ text: behind[1], start: behind.index, end: behind.index + behind[0].length })
    }
  }
  return out
}

/** Cut trailing brackets that say nothing about which version of a recording this is: a re-issue
 *  ("(2024 Remaster)") or a featuring credit ("(feat. Ursula Rucker)"). Both are cut, so the
 *  version part in front of them can still be read: "Track - Osunlade Remix (feat. Ursula
 *  Rucker)" still names "Osunlade Remix". */
function cutSilentTail(s: string): string {
  let end = s.length
  for (;;) {
    const m = SILENT_TAIL.exec(s.slice(0, end))
    if (!m) return s.slice(0, end)
    const text = m[0].replace(/^\s*[([]/, "").replace(/\s*[)\]]$/, "")
    // A featuring credit says nothing about the version, however many names it has.
    if (FEAT_CREDIT.test(text)) {
      end -= m[0].length
      continue
    }
    // A part with words of its own names a version, and is left where it is.
    if (versionWords(text).length) return s.slice(0, end)
    end -= m[0].length
  }
}

/** Cut every bracketed part off the end of the title, however many there are: "Around the World -
 *  Kaidi Tatham Remix (Radio Edit)" → "Around the World - Kaidi Tatham Remix". Only trailing
 *  characters go, so offsets taken of what is left still point into the title as given. */
function cutTrailingBrackets(s: string): string {
  let end = s.length
  for (;;) {
    const m = SILENT_TAIL.exec(s.slice(0, end))
    if (!m) return s.slice(0, end)
    end -= m[0].length
  }
}

/** Whether a bracketed or dashed part says what kind of recording it is. "original" only makes a
 *  part a version part when the whole part is an original label; a part that only mentions the
 *  original in passing - "(From the Original Motion Picture Soundtrack)" - is no version at all. */
function isVersionPart(text: string): boolean {
  if (FEAT_CREDIT.test(text)) return false
  if (VERSION_WORD.test(text)) return true
  return ORIGINAL.test(text) && ORIGINAL_LABEL.test(text.trim())
}

/** Whether a part only says the recording was re-issued - "(2017 Remastered Version)" or
 *  " - 2011 Remastered Version": that says a recording was re-issued, not which version of it
 *  this is, so it names no version. A part that says what kind of recording it is besides names
 *  one after all: "Original Mix, 2011 Remastered Version" is this recording, not a re-issue with
 *  nothing of its own in it. */
function reissueOnly(text: string): boolean {
  if (!REMASTER.test(text)) return false
  if (versionWords(text).length) return false
  if (ORIGINAL.test(text)) return false
  // Nothing but the generic "version" says which kind of recording this is.
  VERSION_WORDS_ALL.lastIndex = 0
  for (let m = VERSION_WORDS_ALL.exec(text); m; m = VERSION_WORDS_ALL.exec(text)) {
    if (m[0].toLowerCase() !== "version") return false
  }
  return true
}

/** Whether a part says this recording is *the* original: it says "original" and has no words of
 *  its own once the generic ones go - "(Original Sin Remix)" says more than that. */
function originalOnly(text: string): boolean {
  return ORIGINAL.test(text) && versionWords(text).length === 0
}

/** "live", as a word of its own: how many a part has is weighed by the live test below. */
const LIVE_WORD = /\blive\b/gi

/** The words that may not follow "live in"/"live on" and still be a live credit: they carry on the
 *  song's own words rather than naming a place, a show or a year - "(Live in the Moment)",
 *  "(Live On)", "(Live In The Moment)". Shape 3 of the live test. */
const LIVE_IN_ON_NOT = new Set([
  "the", "a", "an", "my", "your", "our", "this", "that", "me", "you", "us", "it", "love", "forever",
  "earth",
])

/** Shape 2 and 3: a word that starts with a capital letter of some script, or with a capital or a
 *  digit - checked case-sensitively, whatever case the keyword is read in. */
const STARTS_UPPERCASE = /^[\p{Lu}]/u
const STARTS_UPPERCASE_OR_DIGIT = /^[\p{Lu}\p{N}]/u

/**
 * Whether a part whose only version word is "live" is the song's own words or a live credit.
 *
 * The test is a positive one: a part is a live credit only when it has one of the shapes below, and
 * anything that fits none of them is taken for the song's own words. Cutting a real song word out of
 * a title is the worst outcome and missing a live credit is the acceptable one, so these are the
 * shapes a credit has to be - not words that excuse a part. Case is only weighed where the rule says
 * so ("(Live à Paris)" counts, an accentless "(Live a paris)" does not), and the apostrophes are
 * out of t before the shapes are read.
 *
 *  0. More than one "live" in the part: "(Live and Let Live)", "(Live, Baby, Live)".
 *  1. The part is "live" or "live version", and nothing else.
 *  2. "live" leads where the recording happened, and more text follows it: "(Live at the Lyceum)",
 *     "(Live from Brixton)", "(Live @ Wembley)", "(Live à Paris)" - and an accentless French "à"
 *     written as an "a" only counts when a capital letter follows it: "(Live a Paris)".
 *  3. "live in"/"live on" and then a word that starts with a capital or a digit and is no word of
 *     the song's own: "(Live in Concert)", "(Live in Paris)", "(Live on KEXP)", "(Live in 1994)" -
 *     but not "(Live in the Moment)", "(Live In The Moment)", "(Live On)" or "(Live On!)".
 *  4. "live" then , - – : - with optional whitespace either side of it - and then a digit or a
 *     capital: "(Live, 1975)", "(Live ,1975)", "(Live - Wembley 1994)", "(Live: Wembley)".
 *  5. One or two words and then "live", the part ending there (or with "version" after it), and no
 *     word of the song's own before it: "(Recorded Live)", "(BBC Live)", "(1994 Live)",
 *     "(Recorded Live Version)".
 *  6. A final "live" joined to what is before it by " - ", " – ", ", " or ": ": "(Part I - Live)",
 *     "(Pt. I, Live)", "(Act I: Live)", "(Part I - Live at Wembley)".
 */
function songWordsLive(text: string): boolean {
  const t = text.replace(/['’]/g, "").trim()
  // 0. Two "live"s and the song is talking, not a credit: "(Live and Let Live)".
  if ((t.match(LIVE_WORD) ?? []).length > 1) return true
  // 1. "live", or "live version", and nothing else.
  if (/^live(?:\s+version)?$/i.test(t)) return false
  // 2. "live" leads where the recording happened.
  if (/^live\s+(?:at\b|from\b|@|à)(?=\s*\S)/i.test(t)) return false
  // An accentless French "à" is written as an "a", and only a capital letter after it says the
  // French preposition rather than the song's own words: "(Live a Paris)" is a credit, "(Live a
  // paris)" is not.
  const accentless = /^live\s+a\s+(\S+)/i.exec(t)
  if (accentless && STARTS_UPPERCASE.test(accentless[1])) return false
  // 3. "live in"/"live on" and then a word naming a place, a show or a year.
  const inOn = /^live\s+(?:in|on)\s+(\S+)/i.exec(t)
  if (inOn && !LIVE_IN_ON_NOT.has(inOn[1].toLowerCase()) && STARTS_UPPERCASE_OR_DIGIT.test(inOn[1])) return false
  // 4. "live" then , - – : - with optional whitespace either side of it - and then a digit or a
  // capital: "(Live, 1975)", "(Live ,1975)", "(Live - Wembley 1994)", "(Live: Wembley)".
  const punct = /^live\s*[,–\-:]\s*(\S+)/i.exec(t)
  if (punct && STARTS_UPPERCASE_OR_DIGIT.test(punct[1])) return false
  // 5. One or two words and then "live", ending the part (or with "version" after it), and no word
  // of the song's own before it: "(Recorded Live)", "(BBC Live)", "(1994 Live)".
  const words = t.split(/\s+/).filter(Boolean)
  const last = words.length - 1
  const tailIsVersion = last >= 0 && /^version$/i.test(words[last])
  const liveAt = last - (tailIsVersion ? 1 : 0)
  const before = words[liveAt - 1]?.toLowerCase()
  if (liveAt >= 1 && liveAt <= 2 && words[liveAt]?.toLowerCase() === "live" && !!before && !SONG_WORDS_LIVE.has(before)) return false
  // 6. A final "live" joined to what is before it by punctuation: "(Part I - Live)", "(Act I: Live)".
  if (/^.*[,–\-:] (?:live(?:\s+version)?|live\s+(?:at|from|in|on)\b.*)$/i.test(t)) return false
  return true
}

/** Whether a part says only that the recording was live: "live" is the only version word in it,
 *  so nothing else tells this recording from another - "(Live at the Lyceum)", not "(Live Dub)".
 *  A generic "version" does not count as another version word: "(Live Version)" is live only. */
function liveOnly(text: string): boolean {
  VERSION_WORDS_ALL.lastIndex = 0
  let found: string | undefined
  let count = 0
  for (let m = VERSION_WORDS_ALL.exec(text); m; m = VERSION_WORDS_ALL.exec(text)) {
    if (m[0].toLowerCase() === "version") continue
    count++
    found = m[0].toLowerCase()
  }
  return count === 1 && found === "live"
}

/** Whether every version word in a part is "live" (one or more of them; a generic "version" doesn't count). */
function onlyLiveWords(text: string): boolean {
  VERSION_WORDS_ALL.lastIndex = 0
  let found = 0
  for (let m = VERSION_WORDS_ALL.exec(text); m; m = VERSION_WORDS_ALL.exec(text)) {
    if (m[0].toLowerCase() === "version") continue
    found++
    if (m[0].toLowerCase() !== "live") return false
  }
  return found > 0
}

/** Two parts name the very same words, however they are ordered. */
function sameWords(a: string[], b: string[]): boolean {
  const as = new Set(a)
  const bs = new Set(b)
  if (as.size !== bs.size) return false
  for (const w of as) if (!bs.has(w)) return false
  return true
}

/**
 * Whether a candidate's title names this file's own version, names a different one, or
 * says nothing about it: only a title's version parts are weighed (see versionParts),
 * and only the words that tell one version from another. "same" needs the very same
 * words, in any order - "Radio Edit" is not "(Extended Radio Edit)", and a file whose
 * version is "Osunlade's Diaspora Remix" is not the recording titled "Hold It Down
 * (Kaidi Tatham remix)". A file that names no version of its own ("Remix", or none at
 * all) is never a clash: a source that does name a remixer is "named", not "other". A source
 * naming nothing but the original is another version from one the file names.
 * A candidate's several version parts are weighed as the union of their words, so a
 * re-issue part like "(2024 Remaster)" adds none; parts that together say only "a remix"
 * name nobody, and are no clash against a file that does name its version.
 */
export function versionMatch(fileVersion: string | undefined | null, candidateTitle: string): "same" | "other" | "none" | "named" {
  const named = (fileVersion ?? "").trim()
  const have = versionWords(named)
  const parts = versionParts(candidateTitle)
  if (!parts.length) return "none"
  // A file with no version at all says nothing about its own, whoever the source names.
  if (!named) return "none"
  // A file whose version only says it was re-issued names no version of its own either.
  if (REMASTER.test(named) && have.length === 0) return "none"
  // An original's own, and only when its version says nothing else: "Original Sin Remix" is a
  // named version, weighed like any other. Only a part with no words of its own is this
  // recording, so "Track (Original Sin Remix)" is another version, not the original.
  if (ORIGINAL.test(named) && !have.length) return parts.some((p) => originalOnly(p.text)) ? "same" : "other"
  // A file that says this is the original, and says something else of its own besides ("Original
  // Vocal Mix"), is not a part that only says it is a remix ("Vocal Remix").
  if (ORIGINAL.test(named) && parts.some((p) => REMIX_WORD.test(p.text) && !ORIGINAL.test(p.text))) return "other"
  // A file whose version is only generic words names nobody, so a source that does name one
  // is "named" - not a clash, since the file never claimed a version of its own. A source that
  // says this is the original *is* another version from one the file never claimed to be.
  if (!have.length) {
    if (parts.some((p) => originalOnly(p.text))) return "other"
    return parts.some((p) => versionWords(p.text).length > 0) ? "named" : "same"
  }
  // A file whose version is only the word "live" says that it was live and nothing more, so a part
  // that says "live" and no other version word is this file's own - and any part that says more
  // than that is another version.
  if (have.length === 1 && have[0] === "live") return parts.some((p) => liveOnly(p.text)) ? "same" : "other"
  // The file's words against every part the candidate names, taken together.
  const theirs = uniq(parts.flatMap((p) => versionWords(p.text)))
  // Parts that together only say it is a remix, edit or dub name nobody, so they are no clash -
  // unless they say it is the original, which is another version from one the file names.
  if (!theirs.length) return parts.some((p) => originalOnly(p.text)) ? "other" : "none"
  return sameWords(have, theirs) ? "same" : "other"
}

// ---------- similarity ----------

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0
  if (!a.length || !b.length) return 0
  const matchDist = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1)
  const aMatches = new Array<boolean>(a.length).fill(false)
  const bMatches = new Array<boolean>(b.length).fill(false)
  let matches = 0
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - matchDist)
    const hi = Math.min(i + matchDist + 1, b.length)
    for (let j = lo; j < hi; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue
      aMatches[i] = bMatches[j] = true
      matches++
      break
    }
  }
  if (!matches) return 0
  let t = 0
  let k = 0
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue
    while (!bMatches[k]) k++
    if (a[i] !== b[k]) t++
    k++
  }
  const m = matches
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3
  let prefix = 0
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++
  return jaro + prefix * 0.1 * (1 - jaro)
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>()
  const str = s.replace(/ /g, "")
  for (let i = 0; i < str.length - 1; i++) {
    const g = str.slice(i, i + 2)
    out.set(g, (out.get(g) ?? 0) + 1)
  }
  return out
}

export function dice(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0
  if (a.length < 2 || b.length < 2) return 0
  const A = bigrams(a)
  const B = bigrams(b)
  let inter = 0
  let total = 0
  for (const [g, n] of A) {
    inter += Math.min(n, B.get(g) ?? 0)
    total += n
  }
  for (const n of B.values()) total += n
  return (2 * inter) / total
}

/** Token-set ratio: robust to word re-ordering and extra words on one side. */
export function tokenSet(a: string, b: string): number {
  const A = new Set(a.split(" ").filter(Boolean))
  const B = new Set(b.split(" ").filter(Boolean))
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const t of A) if (B.has(t)) inter++
  const smaller = Math.min(A.size, B.size)
  const larger = Math.max(A.size, B.size)
  // Containment weighted with a mild penalty for extra tokens.
  return (inter / smaller) * 0.8 + (inter / larger) * 0.2
}

/** 0..1 similarity between two already-normalised strings. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const jw = jaroWinkler(a, b)
  const ts = tokenSet(a, b)
  const dc = dice(a, b)
  // Jaro-Winkler over-rewards shared prefixes on short strings.
  const blended = Math.max(ts, dc * 0.95, jw * (Math.min(a.length, b.length) < 6 ? 0.85 : 0.97))
  return Math.min(1, blended)
}

export function titleSimilarity(a: string | undefined, b: string | undefined): number {
  const full = similarity(normTitle(a), normTitle(b))
  const bare = similarity(bareTitle(a), bareTitle(b))
  // Versions like "(Dubplate)" shouldn't sink an otherwise exact match.
  return Math.max(full, bare * 0.96)
}

/** Compare artist lists - the primary artist matters most. */
export function artistSimilarity(a: string[] | string | undefined, b: string[] | string | undefined): number {
  const la = (Array.isArray(a) ? a : a ? splitArtists(a).artists : []).map(normArtist).filter(Boolean)
  const lb = (Array.isArray(b) ? b : b ? splitArtists(b).artists : []).map(normArtist).filter(Boolean)
  if (!la.length || !lb.length) return 0
  const joinedA = la.join(" ")
  const joinedB = lb.join(" ")
  const whole = similarity(joinedA, joinedB)
  // best match per artist in A, averaged - order independent
  let sum = 0
  for (const x of la) sum += Math.max(...lb.map((y) => similarity(x, y)))
  const perArtist = sum / la.length
  let sumB = 0
  for (const y of lb) sumB += Math.max(...la.map((x) => similarity(x, y)))
  const perArtistB = sumB / lb.length
  return Math.max(whole, (perArtist + perArtistB) / 2, Math.max(perArtist, perArtistB) * 0.9)
}

// ---------- artist splitting ----------

const FEAT_SPLIT = /\s+(?:feat\.?|ft\.?|featuring|w\/)\s+/i
const VS_SPLIT = /\s+(?:vs\.?|versus|v\.?|clash)\s+/i
const AND_SPLIT = /\s*(?:,|&|\+|\band\b|\bx\b|\/)\s*/i

export interface SplitArtists {
  artists: string[]
  featuring: string[]
  relation?: "&" | "vs" | "x"
}

/** "A & B feat. C" → { artists: [A, B], featuring: [C] } */
export function splitArtists(input: string, knownArtists?: Set<string>): SplitArtists {
  let s = collapseSpaces(input.replace(/[()[\]]/g, " "))
  const featuring: string[] = []
  const featIdx = s.search(FEAT_SPLIT)
  if (featIdx >= 0) {
    const rest = s.slice(featIdx).replace(FEAT_SPLIT, "")
    s = s.slice(0, featIdx)
    featuring.push(...rest.split(AND_SPLIT).map(collapseSpaces).filter(Boolean))
  }
  if (VS_SPLIT.test(s)) {
    return {
      artists: s.split(VS_SPLIT).map(collapseSpaces).filter(Boolean),
      featuring,
      relation: "vs",
    }
  }
  // Don't break up known names containing "&" (e.g. "Sly & Robbie").
  if (knownArtists?.has(normArtist(s))) return { artists: [collapseSpaces(s)], featuring }
  const hasX = /\s+x\s+/i.test(s)
  const parts = s.split(AND_SPLIT).map(collapseSpaces).filter(Boolean)
  if (parts.length > 1) return { artists: parts, featuring, relation: hasX ? "x" : "&" }
  return { artists: parts.length ? parts : [], featuring }
}

// ---------- casing ----------

function capitalizeWord(w: string, isFirst: boolean): string {
  const m = w.match(/^([^A-Za-z0-9$\u00c0-\u024f]*)(.*?)([^A-Za-z0-9$.\u00c0-\u024f]*)$/)
  if (!m) return w
  const [, pre, core, post] = m
  const lower = core.toLowerCase()
  const fixed = FIXED_CASE.get(lower)
  if (fixed) return pre + fixed + post
  if (!isFirst && !pre && SMALL_WORDS.has(lower)) return pre + lower + post
  const cased = lower
    .replace(/(^|-)([a-z\u00e0-\u00ff])/g, (_, p: string, c: string) => p + c.toUpperCase())
    .replace(/^O'([a-z])/, (_, c: string) => "O'" + c.toUpperCase())
  return pre + cased + post
}

/** Title-case strings that arrive ALL LOWER or ALL UPPER; leave mixed case alone. */
export function smartCase(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, "")
  if (!letters) return s
  const isLower = letters === letters.toLowerCase()
  const isUpper = letters === letters.toUpperCase() && letters.length > 3
  if (!isLower && !isUpper) return s
  return s
    .split(" ")
    .map((w, i) => capitalizeWord(w, i === 0))
    .join(" ")
}

export function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)]
}
