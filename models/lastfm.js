// Fills in missing artist genres using Last.fm tags.
//
// Spotify often returns an empty `genres` list for artists, so when that
// happens we ask Last.fm (artist.getTopTags) and keep the best few tags.
// Needs LASTFM_API_KEY in .env — without it this quietly does nothing.

const API_URL = 'https://ws.audioscrobbler.com/2.0/'
const MAX_GENRES = 5
const MIN_TAG_COUNT = 15 // Last.fm tag counts are relative (0–100)
const CONCURRENCY = 5
const REQUEST_TIMEOUT_MS = 6000

// Tags that describe the listener, place or era rather than the music.
const IGNORED_TAGS = new Set([
  'seen live',
  'favorites',
  'favourites',
  'favorite',
  'favourite',
  'favorite artists',
  'love',
  'loved',
  'awesome',
  'beautiful',
  'amazing',
  'good',
  'best',
  'all',
  'female vocalists',
  'female vocalist',
  'male vocalists',
  'male vocalist',
  'singer-songwriter',
  'under 2000 listeners',
  'spotify',
  'my music',
  'american',
  'british',
  'canadian',
  'australian',
  'german',
  'french',
  'swedish',
  'korean',
  'japanese',
  'uk',
  'usa'
])

const cache = new Map() // artist name -> genres[]
let warnedAboutMissingKey = false

function cleanTags (tags, artistName) {
  const artist = artistName.toLowerCase()
  const genres = []

  for (const tag of tags) {
    const name = String(tag.name || '')
      .toLowerCase()
      .trim()

    if (!name || Number(tag.count) < MIN_TAG_COUNT) continue
    if (IGNORED_TAGS.has(name)) continue
    if (name === artist || name.includes(artist)) continue
    if (/^\d{2,4}s?$/.test(name)) continue // "90s", "2010"
    if (genres.includes(name)) continue

    genres.push(name)
    if (genres.length === MAX_GENRES) break
  }

  return genres
}

async function lookupGenres (artistName, apiKey) {
  const key = artistName.toLowerCase()
  if (cache.has(key)) return cache.get(key)

  const url = new URL(API_URL)
  url.search = new URLSearchParams({
    method: 'artist.gettoptags',
    artist: artistName,
    autocorrect: '1',
    api_key: apiKey,
    format: 'json'
  })

  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })

  if (!response.ok) throw new Error(`Last.fm HTTP ${response.status}`)

  const data = await response.json()

  // Last.fm reports problems (bad key, unknown artist) inside a 200 response.
  if (data.error) {
    if (data.error === 6) {
      cache.set(key, []) // artist not found: remember so we don't ask again
      return []
    }
    throw new Error(`Last.fm error ${data.error}: ${data.message}`)
  }

  const tags = Array.isArray(data.toptags?.tag) ? data.toptags.tag : []
  const genres = cleanTags(tags, artistName)
  cache.set(key, genres)
  return genres
}

// Runs `worker` over `items` with at most `limit` running at once.
async function runPool (items, limit, worker) {
  let next = 0

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++]
        await worker(item)
      }
    })
  )
}

// Mutates the artist objects in place. Returns true if anything changed,
// so the caller knows whether to save the updated data back to the database.
export async function fillMissingGenres (artists = []) {
  const apiKey = process.env.LASTFM_API_KEY

  if (!apiKey) {
    if (!warnedAboutMissingKey) {
      warnedAboutMissingKey = true
      console.warn(
        'LASTFM_API_KEY is not set, so missing genres are not filled in.'
      )
    }
    return false
  }

  const missing = artists.filter(
    artist =>
      artist?.name &&
      !artist.genresLookedUp &&
      (!Array.isArray(artist.genres) || artist.genres.length === 0)
  )

  if (missing.length === 0) return false

  let changed = false

  await runPool(missing, CONCURRENCY, async artist => {
    try {
      artist.genres = await lookupGenres(artist.name, apiKey)
      artist.genresLookedUp = true // don't ask again, even if there are none
      changed = true
    } catch (error) {
      // Leave it unmarked so a later page view can try again.
      console.error(`Genre lookup failed for ${artist.name}:`, error.message)
    }
  })

  return changed
}
