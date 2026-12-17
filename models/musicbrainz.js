// Fill in missing Spotify artist genres with MusicBrainz metadata.
// MusicBrainz is free for noncommercial use and does not require an API key.
// Its public API allows one request per second, so all requests are queued
// and cached for the lifetime of this process. Results are also saved with
// each mismatch in PostgreSQL.

const API_ROOT = 'https://musicbrainz.org/ws/2'
const USER_AGENT = 'Mismatchify/1.0 (https://github.com/arianna-lnsng/mismatchifyv2)'
const MAX_GENRES = 5
const MIN_REQUEST_INTERVAL_MS = 1100
const REQUEST_TIMEOUT_MS = 10_000

const genreCache = new Map()
let requestQueue = Promise.resolve()
let lastRequestStartedAt = 0

function sleep (milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function normalizeName (name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim()
}

function musicBrainzGet (url) {
  const makeRequest = async () => {
    const wait = MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestStartedAt)
    if (wait > 0) await sleep(wait)

    lastRequestStartedAt = Date.now()
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })

    if (!response.ok) {
      throw new Error(`MusicBrainz HTTP ${response.status}`)
    }

    return response.json()
  }

  const queuedRequest = requestQueue.then(makeRequest, makeRequest)
  // Keep the queue usable after a failed request while returning the original
  // error to the caller.
  requestQueue = queuedRequest.then(() => undefined, () => undefined)
  return queuedRequest
}

async function fetchGenres (artistName) {
  const normalizedName = normalizeName(artistName)
  const searchUrl = new URL(`${API_ROOT}/artist`)
  const escapedPhrase = artistName.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
  searchUrl.search = new URLSearchParams({
    query: `artist:"${escapedPhrase}"`,
    limit: '10',
    fmt: 'json'
  })

  const searchResult = await musicBrainzGet(searchUrl)
  const candidates = Array.isArray(searchResult.artists)
    ? searchResult.artists
    : []
  // Artist names are not unique. Only use a result with an exact normalized
  // name match instead of assigning another artist's genres by mistake.
  const match = candidates.find(
    artist => normalizeName(artist.name) === normalizedName && artist.id
  )

  if (!match) return []

  const lookupUrl = new URL(`${API_ROOT}/artist/${encodeURIComponent(match.id)}`)
  lookupUrl.search = new URLSearchParams({ inc: 'genres', fmt: 'json' })
  const artistResult = await musicBrainzGet(lookupUrl)
  const genres = Array.isArray(artistResult.genres) ? artistResult.genres : []

  return genres
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0))
    .map(genre => String(genre.name || '').trim())
    .filter(Boolean)
    .slice(0, MAX_GENRES)
}

function lookupGenres (artistName) {
  const key = normalizeName(artistName)
  if (genreCache.has(key)) return genreCache.get(key)

  const result = fetchGenres(artistName)
    .then(genres => {
      genreCache.set(key, genres)
      return genres
    })
    .catch(error => {
      genreCache.delete(key)
      throw error
    })

  // Store the in-flight promise too so simultaneous requests for the same
  // artist share one lookup rather than queueing duplicates.
  genreCache.set(key, result)
  return result
}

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

// Mutates artists in place; callers persist changed profile data in Postgres.
export async function fillMissingGenres (artists = []) {
  const missing = artists.filter(
    artist =>
      artist?.name &&
      (!artist.genresLookedUp || artist.genreSource !== 'musicbrainz') &&
      (!Array.isArray(artist.genres) || artist.genres.length === 0)
  )

  if (missing.length === 0) return false

  let changed = false

  await runPool(missing, 5, async artist => {
    try {
      artist.genres = await lookupGenres(artist.name)
      artist.genresLookedUp = true
      artist.genreSource = 'musicbrainz'
      changed = true
    } catch (error) {
      // Leave failed requests unmarked so a later page view can retry.
      console.error(`MusicBrainz genre lookup failed for ${artist.name}:`, error.message)
    }
  })

  return changed
}
