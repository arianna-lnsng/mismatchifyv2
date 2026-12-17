// Compatibility scoring for a pair of listeners.
// Pure functions only (no database access) so they are easy to test.

// Raw overlap between two people is usually small, so the final score is
// curved to feel natural: 1 = linear, lower = more generous.
// 0.6 turns a raw 0.30 into ~49% and a raw 0.70 into ~81%.
const SCORE_CURVE = 0.6

const WEIGHTS = { genres: 0.5, artists: 0.25, tracks: 0.25 }

function normalise (text) {
  return (text || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '') // "(feat. X)", "[Explicit]"
    .replace(/ - .*(remaster|version|edit|live|mono|stereo).*$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// Same song, different release (album, single, remaster) => same key.
export function trackKey (track) {
  return `${normalise(track.name)}|${normalise(track.artists?.[0]?.name)}`
}

export function artistKey (artist) {
  return artist.id || artist.uri || normalise(artist.name)
}

// Items near the top of someone's list count for more.
function rankWeights (items, keyFn) {
  const weights = new Map()

  items.forEach((item, index) => {
    const key = keyFn(item)
    if (key && !weights.has(key)) {
      weights.set(key, 1 - index / items.length)
    }
  })

  return weights
}

// Rank-weighted Jaccard similarity: 0 = nothing shared, 1 = identical.
function weightedOverlap (first, second, keyFn) {
  const a = rankWeights(first, keyFn)
  const b = rankWeights(second, keyFn)

  if (a.size === 0 || b.size === 0) return null

  let shared = 0
  let union = 0

  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const weightA = a.get(key) ?? 0
    const weightB = b.get(key) ?? 0
    shared += Math.min(weightA, weightB)
    union += Math.max(weightA, weightB)
  }

  return union === 0 ? null : shared / union
}

function genreProfile (artists) {
  const profile = new Map()

  artists.forEach((artist, index) => {
    const weight = 1 - index / artists.length

    for (const genre of artist.genres || []) {
      profile.set(genre, (profile.get(genre) ?? 0) + weight)
    }
  })

  return profile
}

// A person's top genres, strongest first (top artists count for more).
export function topGenres (artists = [], limit = 10) {
  return [...genreProfile(artists)]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([genre]) => genre)
}

// Cosine similarity of two genre profiles: 0–1.
function cosine (a, b) {
  if (a.size === 0 || b.size === 0) return null

  let dot = 0
  let normA = 0
  let normB = 0

  for (const value of a.values()) normA += value * value
  for (const value of b.values()) normB += value * value
  for (const [genre, value] of a) dot += value * (b.get(genre) ?? 0)

  return dot / Math.sqrt(normA * normB)
}

// Returns a whole number 0–100, or null when there is nothing to compare.
export function compatibilityScore (ownerRange, guestRange) {
  const parts = [
    {
      weight: WEIGHTS.genres,
      value: cosine(
        genreProfile(ownerRange.artists),
        genreProfile(guestRange.artists)
      )
    },
    {
      weight: WEIGHTS.artists,
      value: weightedOverlap(ownerRange.artists, guestRange.artists, artistKey)
    },
    {
      weight: WEIGHTS.tracks,
      value: weightedOverlap(ownerRange.tracks, guestRange.tracks, trackKey)
    }
  ].filter(part => part.value !== null)

  if (parts.length === 0) return null

  // If a signal is missing (e.g. no genres), share its weight among the rest.
  const totalWeight = parts.reduce((sum, part) => sum + part.weight, 0)
  const raw =
    parts.reduce((sum, part) => sum + part.value * part.weight, 0) / totalWeight

  return Math.round(100 * Math.pow(Math.min(Math.max(raw, 0), 1), SCORE_CURVE))
}
