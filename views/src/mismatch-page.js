const pageParams = new URLSearchParams(window.location.search)
const code = pageParams.get('code')
const requestedRole = pageParams.get('role')
const rangeSelect = document.getElementById('timeRange')
const mismatchStatus = document.getElementById('mismatchStatus')
const playlistButton = document.getElementById('makePlaylist')
const playlistStatus = document.getElementById('playlistStatus')

const scoreHero = document.getElementById('scoreHero')
const matchValue = document.getElementById('matchValue')
const matchHeading = document.getElementById('mismatchHeading')

const reduceMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)'
).matches

let role = requestedRole
let missedTracks = []
let otherUserName = ''
let createdPlaylist = null
let creatingPlaylist = false

// ---- Scroll reveal -------------------------------------------------------
// Elements marked here fade/slide in the first time they scroll into view.
const revealObserver =
  'IntersectionObserver' in window && !reduceMotion
    ? new IntersectionObserver(
        entries => {
          entries.forEach(entry => {
            if (!entry.isIntersecting) return

            const element = entry.target
            element.classList.add('is-visible')
            revealObserver.unobserve(element)

            // Drop the stagger delay once revealed so hover feels instant.
            setTimeout(() => {
              element.style.transitionDelay = ''
            }, 1200)
          })
        },
        { threshold: 0.15, rootMargin: '0px 0px -8% 0px' }
      )
    : null

function markReveal (element, index = 0) {
  if (!revealObserver) return

  element.classList.add('reveal')
  element.style.transitionDelay = `${Math.min(index, 6) * 70}ms`
  revealObserver.observe(element)
}

document
  .querySelectorAll(
    'main > section:not(#scoreHero):not(#mismatchColumns), #ownerPanel, #guestPanel, main > p'
  )
  .forEach(element => markReveal(element))

// ---- Compatibility score -------------------------------------------------
let scoreFrame = 0

function showScore (score) {
  cancelAnimationFrame(scoreFrame)

  if (typeof score !== 'number') {
    matchValue.textContent = '--'
    scoreHero.style.setProperty('--score', 0)
    matchHeading.removeAttribute('aria-label')
    return
  }

  scoreHero.style.setProperty('--score', score)
  matchHeading.setAttribute('aria-label', `${score}% match`)

  if (reduceMotion) {
    matchValue.textContent = score
    return
  }

  const start = performance.now()
  const duration = 1400

  const tick = now => {
    const progress = Math.min((now - start) / duration, 1)
    const eased = 1 - Math.pow(1 - progress, 3)
    matchValue.textContent = Math.round(score * eased)

    if (progress < 1) scoreFrame = requestAnimationFrame(tick)
  }

  scoreFrame = requestAnimationFrame(tick)
}

if (rangeSelect) {
  const initialRange = pageParams.get('range')
  rangeSelect.value = ['short_term', 'medium_term', 'long_term'].includes(
    initialRange
  )
    ? initialRange
    : 'medium_term'

  rangeSelect.addEventListener('change', () => {
    const nextUrl = new URL(window.location.href)
    nextUrl.searchParams.set('range', rangeSelect.value)
    window.history.replaceState({}, '', nextUrl)

    createdPlaylist = null
    playlistStatus.textContent = ''
    loadMismatch()
  })
}

async function readResponse (response) {
  const text = await response.text()
  let data = {}

  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(text || `Request failed with HTTP ${response.status}.`)
  }

  if (!response.ok) {
    const message =
      data.error?.message ||
      (typeof data.error === 'string' ? data.error : null) ||
      `Request failed with HTTP ${response.status}.`

    throw new Error(message)
  }

  return data
}

function showItems (listId, items = [], type, limit = Infinity) {
  const list = document.getElementById(listId)
  if (!list) return

  list.replaceChildren()

  const visibleItems = items.slice(0, limit)

  if (visibleItems.length === 0) {
    const row = document.createElement('li')
    row.textContent = `No unique ${type} found.`
    list.appendChild(row)
    markReveal(row)
    return
  }

  visibleItems.forEach((item, index) => {
    const row = document.createElement('li')

    if (type === 'songs' && item.artists?.length) {
      const names = item.artists.map(artist => artist.name).join(', ')
      row.textContent = `${item.name} — ${names}`
    } else {
      row.textContent = item.name || 'Unknown'
    }

    list.appendChild(row)
    markReveal(row, index)
  })
}

function showGenres (listId, genres = [], otherGenres = []) {
  const list = document.getElementById(listId)
  if (!list) return

  list.replaceChildren()

  if (genres.length === 0) {
    const row = document.createElement('li')
    row.textContent = 'No genre data yet.'
    list.appendChild(row)
    markReveal(row)
    return
  }

  const shared = new Set(otherGenres)

  genres.forEach((genre, index) => {
    const row = document.createElement('li')
    row.textContent = genre

    if (shared.has(genre)) {
      row.classList.add('shared')
      row.title = 'You both listen to this'

      const tag = document.createElement('span')
      tag.className = 'tag'
      tag.textContent = 'both'
      row.appendChild(tag)
    }

    list.appendChild(row)
    markReveal(row, index)
  })
}

function showFeaturedTrack (track) {
  const feature = document.getElementById('featuredTrack')
  if (!feature) return

  if (!track) {
    feature.textContent = 'No unique tracks for this time period.'
    return
  }

  const artistNames = (track.artists || [])
    .map(artist => artist.name)
    .filter(Boolean)
    .join(', ')

  feature.textContent = artistNames
    ? `${track.name} — ${artistNames}`
    : track.name
}

function orderPanelsForViewer () {
  const columns = document.getElementById('mismatchColumns')
  const ownerPanel = document.getElementById('ownerPanel')
  const guestPanel = document.getElementById('guestPanel')
  if (!columns || !ownerPanel || !guestPanel) return

  if (role === 'guest') {
    columns.replaceChildren(guestPanel, ownerPanel)
  } else {
    columns.replaceChildren(ownerPanel, guestPanel)
  }
}

async function spotifyRequest (path, options = {}) {
  const token = sessionStorage.getItem('spotifyAccessToken')

  if (!token) {
    throw new Error(
      'Your Spotify login expired. Log in again, then reopen this mismatch.'
    )
  }

  const response = await fetch(`https://api.spotify.com/v1${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  })

  return readResponse(response)
}

async function createPlaylist () {
  const trackUris = missedTracks
    .slice(0, 15)
    .filter(track => track.id)
    .map(track => `spotify:track:${track.id}`)

  if (trackUris.length === 0) {
    throw new Error('There are no unique Spotify tracks to add.')
  }

  if (!createdPlaylist) {
    createdPlaylist = await spotifyRequest('/me/playlists', {
      method: 'POST',
      body: JSON.stringify({
        name: `${otherUserName}'s favorites you missed`,
        description: `The top ${trackUris.length} songs ${otherUserName} listens to that you don't share.`,
        public: false
      })
    })
  }

  await spotifyRequest(
    `/playlists/${encodeURIComponent(createdPlaylist.id)}/items`,
    {
      method: 'POST',
      body: JSON.stringify({ uris: trackUris })
    }
  )

  return createdPlaylist
}

if (playlistButton) {
  playlistButton.addEventListener('click', async () => {
    if (creatingPlaylist) return

    creatingPlaylist = true
    playlistButton.disabled = true
    playlistStatus.textContent = 'Creating your private playlist…'

    try {
      const playlist = await createPlaylist()

      playlistStatus.replaceChildren(
        document.createTextNode('Playlist created: '),
        Object.assign(document.createElement('a'), {
          href: playlist.external_urls.spotify,
          textContent: playlist.name,
          target: '_blank',
          rel: 'noopener noreferrer'
        })
      )
    } catch (error) {
      console.error(error)
      playlistStatus.textContent = error.message
      playlistButton.disabled = false
    } finally {
      creatingPlaylist = false
    }
  })
}

async function loadMismatch () {
  if (!code) {
    mismatchStatus.textContent = 'This comparison link is missing its code.'
    return
  }

  try {
    const range = rangeSelect?.value || 'medium_term'
    const response = await fetch(
      `/api/mismatches/${encodeURIComponent(code)}?range=${encodeURIComponent(
        range
      )}`
    )
    const result = await readResponse(response)

    if (result.status !== 'joined') {
      showScore(null)
      mismatchStatus.textContent = 'Waiting for the other person to join.'
      return
    }

    const saved = JSON.parse(
      sessionStorage.getItem('mismatchifyDashboardData') || 'null'
    )
    const currentUserId = saved?.profile?.id

    if (role !== 'owner' && role !== 'guest') {
      role =
        currentUserId === result.ownerSpotifyId
          ? 'owner'
          : currentUserId === result.guestSpotifyId
          ? 'guest'
          : null
    }

    if (role !== 'owner' && role !== 'guest') {
      throw new Error(
        'Could not identify your side of this comparison. Open the invite link and log in again.'
      )
    }

    const ownerName = result.ownerName || 'First listener'
    const guestName = result.guestName || 'Second listener'

    document.getElementById('ownerName').textContent = ownerName
    document.getElementById('guestName').textContent = guestName

    const ownerTracks = result.ownerUniqueTracks || []
    const guestTracks = result.guestUniqueTracks || []

    if (role === 'owner') {
      otherUserName = guestName
      missedTracks = guestTracks
    } else {
      otherUserName = ownerName
      missedTracks = ownerTracks
    }

    showGenres('ownerGenres', result.ownerTopGenres, result.guestTopGenres)
    showGenres('guestGenres', result.guestTopGenres, result.ownerTopGenres)

    showItems('ownerTracks', ownerTracks, 'songs', 10)
    showItems('guestTracks', guestTracks, 'songs', 10)
    showItems('ownerArtists', result.ownerUniqueArtists || [], 'artists')
    showItems('guestArtists', result.guestUniqueArtists || [], 'artists')

    orderPanelsForViewer()
    showFeaturedTrack(missedTracks[0])

    document.getElementById('mismatchColumns').hidden = false
    showScore(result.compatibility)
    mismatchStatus.textContent = `You and ${otherUserName} — scroll to see what you’re missing.`
    playlistButton.textContent = `Create Playlist`
    playlistButton.disabled = missedTracks.length === 0
  } catch (error) {
    console.error(error)
    mismatchStatus.textContent = error.message
  }
}

loadMismatch()
