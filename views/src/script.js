const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID
const redirectUri =
  import.meta.env.VITE_SPOTIFY_REDIRECT_URI || 'http://127.0.0.1:5173/callback'

// Invite and mismatch pages also use ?code=..., so only treat ?code as a
// Spotify sign-in result on the redirect (callback) page itself.
const callbackPath = new URL(redirectUri).pathname.replace(/\/+$/, '') || '/'
const isCallbackPage =
  (window.location.pathname.replace(/\/+$/, '') || '/') === callbackPath

const timeRanges = ['short_term', 'medium_term', 'long_term']
const scopes = [
  'user-read-private',
  'user-read-email',
  'user-top-read',
  'playlist-modify-private'
]

const loginButton = document.getElementById('loginButton')
const loginStatus = document.getElementById('loginStatus')

function setStatus (message) {
  if (loginStatus) loginStatus.textContent = message
}

function randomString (length) {
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
  const bytes = crypto.getRandomValues(new Uint8Array(length))

  return Array.from(bytes, byte => chars[byte % chars.length]).join('')
}

async function createCodeChallenge (verifier) {
  const data = new TextEncoder().encode(verifier)
  const digest = await crypto.subtle.digest('SHA-256', data)

  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

async function readResponse (response) {
  const text = await response.text()
  let data = {}

  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    // Non-JSON bodies (e.g. an HTML error page) are too noisy to show.
    throw new Error(
      response.ok
        ? 'The server sent an unexpected response.'
        : `Request failed with HTTP ${response.status}.`
    )
  }

  if (!response.ok) {
    throw new Error(
      data.error_description ||
        data.error?.message ||
        (typeof data.error === 'string' ? data.error : null) ||
        data.message ||
        `Request failed with HTTP ${response.status}.`
    )
  }

  return data
}

async function startLogin () {
  if (!clientId) {
    setStatus(
      'Spotify Client ID is missing. Add VITE_SPOTIFY_CLIENT_ID to your .env file and restart Vite.'
    )
    return
  }

  const appOrigin = new URL(redirectUri).origin

  if (window.location.origin !== appOrigin) {
    setStatus(`Open this app at ${appOrigin} first.`)
    return
  }

  const pageParams = new URLSearchParams(window.location.search)
  const joinCode = pageParams.get('join')
  const joinRange = pageParams.get('range')

  if (joinCode) {
    sessionStorage.setItem('joinMismatchCode', joinCode)
    sessionStorage.setItem('joinMismatchRange', joinRange || 'short_term')
  } else {
    sessionStorage.removeItem('joinMismatchCode')
    sessionStorage.removeItem('joinMismatchRange')
  }

  if (loginButton) loginButton.disabled = true
  setStatus('Connecting to Spotify…')

  try {
    const verifier = randomString(96)
    const state = randomString(32)
    const challenge = await createCodeChallenge(verifier)

    sessionStorage.setItem('spotifyVerifier', verifier)
    sessionStorage.setItem('spotifyState', state)

    const query = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: scopes.join(' '),
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state
    })

    window.location.assign(
      `https://accounts.spotify.com/authorize?${query.toString()}`
    )
  } catch (error) {
    console.error(error)
    if (loginButton) loginButton.disabled = false
    setStatus(error.message || 'Could not start Spotify sign-in.')
  }
}

async function exchangeCodeForToken (code, verifier) {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    })
  })

  const data = await readResponse(response)

  if (!data.access_token) {
    throw new Error('Spotify did not return an access token.')
  }

  return data.access_token
}

async function spotifyGet (accessToken, endpoint) {
  const response = await fetch(`https://api.spotify.com/v1/${endpoint}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  })

  return readResponse(response)
}

async function loadDashboardData (accessToken) {
  const profile = await spotifyGet(accessToken, 'me')
  const rangeEntries = await Promise.all(
    timeRanges.map(async range => {
      const [artists, tracks] = await Promise.all([
        spotifyGet(accessToken, `me/top/artists?limit=10&time_range=${range}`),
        spotifyGet(accessToken, `me/top/tracks?limit=50&time_range=${range}`)
      ])

      return [
        range,
        {
          artists: (artists.items || []).map(artist => ({
            id: artist.id,
            name: artist.name,
            genres: artist.genres || []
          })),
          tracks: (tracks.items || []).map(track => ({
            id: track.id,
            name: track.name,
            artists: (track.artists || []).map(artist => ({
              id: artist.id,
              name: artist.name
            }))
          }))
        }
      ]
    })
  )

  return {
    profile: {
      display_name: profile.display_name || profile.id,
      id: profile.id,
      images: profile.images || []
    },
    ranges: Object.fromEntries(rangeEntries)
  }
}

function getSavedDashboardData () {
  const saved = sessionStorage.getItem('mismatchifyDashboardData')
  if (!saved) return null

  try {
    return JSON.parse(saved)
  } catch (error) {
    console.error('Could not read saved Spotify data:', error)
    return null
  }
}

async function finishLogin () {
  if (!isCallbackPage) return

  const query = new URLSearchParams(window.location.search)
  const code = query.get('code')

  if (query.has('error')) {
    setStatus('Spotify sign-in was cancelled. You can try again.')
    window.history.replaceState({}, document.title, window.location.pathname)
    return
  }

  if (!code) return

  const savedState = sessionStorage.getItem('spotifyState')
  const verifier = sessionStorage.getItem('spotifyVerifier')

  if (!verifier || !savedState || query.get('state') !== savedState) {
    setStatus('Sign-in expired or could not be verified. Try again.')
    window.history.replaceState({}, document.title, window.location.pathname)
    return
  }

  if (loginButton) loginButton.disabled = true
  setStatus('Loading your Spotify listening trends…')

  try {
    const accessToken = await exchangeCodeForToken(code, verifier)
    const dashboardData = await loadDashboardData(accessToken)

    sessionStorage.setItem('spotifyAccessToken', accessToken)
    sessionStorage.setItem(
      'mismatchifyDashboardData',
      JSON.stringify(dashboardData)
    )

    sessionStorage.removeItem('spotifyVerifier')
    sessionStorage.removeItem('spotifyState')

    const joinCode = sessionStorage.getItem('joinMismatchCode')

    if (joinCode) {
      const range = sessionStorage.getItem('joinMismatchRange') || 'short_term'

      const response = await fetch(
        `/api/mismatches/${encodeURIComponent(joinCode)}/join`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            spotifyId: dashboardData.profile.id,
            displayName: dashboardData.profile.display_name,
            ranges: dashboardData.ranges
          })
        }
      )

      await readResponse(response)

      sessionStorage.removeItem('joinMismatchCode')
      sessionStorage.removeItem('joinMismatchRange')

      window.location.replace(
        `/mismatch.html?code=${encodeURIComponent(
          joinCode
        )}&role=guest&range=${encodeURIComponent(range)}`
      )
      return
    }

    window.location.replace('/dashboard.html')
  } catch (error) {
    console.error(error)

    const retryCode = sessionStorage.getItem('joinMismatchCode')
    const retryRange =
      sessionStorage.getItem('joinMismatchRange') || 'short_term'

    sessionStorage.removeItem('joinMismatchCode')
    sessionStorage.removeItem('joinMismatchRange')
    sessionStorage.removeItem('spotifyVerifier')
    sessionStorage.removeItem('spotifyState')

    // Keep the invite in the URL so clicking the button again still joins it.
    const retryUrl = retryCode
      ? `/?join=${encodeURIComponent(retryCode)}&range=${encodeURIComponent(
          retryRange
        )}`
      : window.location.pathname

    window.history.replaceState({}, document.title, retryUrl)

    if (loginButton) {
      loginButton.disabled = false
      loginButton.addEventListener('click', startLogin, { once: true })
    }

    setStatus(error.message || 'Could not load your Spotify data.')
  }
}

function fillList (id, items = []) {
  const list = document.getElementById(id)
  if (!list) return

  list.replaceChildren()

  if (items.length === 0) {
    const row = document.createElement('li')
    row.textContent = 'No results for this period.'
    list.appendChild(row)
    return
  }

  items.slice(0, 10).forEach(item => {
    const row = document.createElement('li')
    row.textContent = item.name || 'Unknown'
    list.appendChild(row)
  })
}

async function loadMismatchList (spotifyId) {
  const list = document.getElementById('mismatchList')
  if (!list) return

  const emptyMessage = document.getElementById('emptyMismatches')
  const status = document.getElementById('mismatchStatus')

  if (!spotifyId) {
    if (status) status.textContent = 'Log in again to load your mismatches.'
    return
  }

  try {
    const response = await fetch(
      `/api/mismatches?spotifyId=${encodeURIComponent(spotifyId)}`
    )
    const data = await readResponse(response)
    const mismatches = data.mismatches || []

    list.replaceChildren()
    if (emptyMessage) emptyMessage.hidden = mismatches.length > 0

    mismatches.forEach(mismatch => {
      const row = document.createElement('li')
      const link = document.createElement('a')
      const range = document.getElementById('timeRange')?.value || 'short_term'

      link.textContent =
        mismatch.status === 'joined'
          ? `${mismatch.ownerName} & ${mismatch.guestName} — View mismatch`
          : `${mismatch.ownerName} — Waiting for friend`

      link.href =
        mismatch.role === 'owner'
          ? `/invite.html?code=${encodeURIComponent(
              mismatch.code
            )}&range=${encodeURIComponent(range)}`
          : `/mismatch.html?code=${encodeURIComponent(
              mismatch.code
            )}&role=guest&range=${encodeURIComponent(range)}`

      row.appendChild(link)

      if (mismatch.role === 'owner') {
        const deleteButton = document.createElement('button')
        deleteButton.type = 'button'
        deleteButton.textContent = 'Delete'
        deleteButton.setAttribute(
          'aria-label',
          `Delete mismatch ${mismatch.code}`
        )

        deleteButton.addEventListener('click', async () => {
          if (
            !window.confirm(
              'Delete this mismatch and its invite? This cannot be undone.'
            )
          ) {
            return
          }

          deleteButton.disabled = true

          try {
            const deleteResponse = await fetch(
              `/api/mismatches/${encodeURIComponent(mismatch.code)}`,
              {
                method: 'DELETE',
                headers: {
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({ spotifyId })
              }
            )

            await readResponse(deleteResponse)
            await loadMismatchList(spotifyId)
          } catch (error) {
            console.error(error)
            if (status) status.textContent = error.message
            deleteButton.disabled = false
          }
        })

        row.append(' ', deleteButton)
      }

      list.appendChild(row)
    })

    if (status) status.textContent = ''
  } catch (error) {
    console.error(error)
    if (status) status.textContent = error.message
  }
}

function showDashboardData () {
  const artistList = document.getElementById('topArtists')
  if (!artistList) return

  const data = getSavedDashboardData()

  if (!data) {
    artistList.textContent = 'No Spotify data found. Please sign in again.'
    return
  }

  const rangeSelect = document.getElementById('timeRange')

  function updateLists () {
    const range = rangeSelect?.value || 'short_term'
    const selected = data.ranges?.[range] || { artists: [], tracks: [] }

    fillList('topArtists', selected.artists || [])
    fillList('topTracks', selected.tracks || [])

    const artistCount = document.getElementById('artistCount')
    const trackCount = document.getElementById('trackCount')
    const displayName = document.getElementById('displayName')

    if (artistCount) {
      artistCount.textContent = `${selected.artists?.length || 0} artists`
    }

    if (trackCount) {
      trackCount.textContent = `${Math.min(
        selected.tracks?.length || 0,
        10
      )} tracks`
    }

    if (displayName) {
      displayName.textContent = data.profile?.display_name || 'Spotify user'
    }
  }

  rangeSelect?.addEventListener('change', updateLists)
  updateLists()
  loadMismatchList(data.profile?.id)
}

function setupCreateMismatchButtons () {
  // Both dashboard buttons use the data-create-mismatch attribute.
  document.querySelectorAll('[data-create-mismatch]').forEach(button => {
    button.addEventListener('click', async () => {
      const status = document.getElementById('mismatchStatus')

      try {
        button.disabled = true
        if (status) status.textContent = 'Creating your invite…'

        const saved = getSavedDashboardData()
        const range =
          document.getElementById('timeRange')?.value || 'short_term'

        if (!saved?.profile || !saved.ranges?.[range]) {
          throw new Error('Your Spotify data is missing. Please log in again.')
        }

        const response = await fetch('/api/mismatches', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            spotifyId: saved.profile.id,
            displayName: saved.profile.display_name,
            ranges: saved.ranges
          })
        })

        const mismatch = await readResponse(response)

        if (!mismatch.code) {
          throw new Error('The server did not return a mismatch code.')
        }

        window.location.assign(
          `/invite.html?code=${encodeURIComponent(
            mismatch.code
          )}&range=${encodeURIComponent(range)}`
        )
      } catch (error) {
        console.error(error)
        if (status) {
          status.textContent = error.message || 'Could not create a mismatch.'
        }
        button.disabled = false
      }
    })
  })
}

function setupInvitePage () {
  const inviteInput = document.getElementById('inviteLink')
  if (!inviteInput) return

  const copyButton = document.getElementById('copyInviteButton')
  const copyStatus = document.getElementById('copyStatus')
  const inviteStatus = document.getElementById('inviteStatus')
  const joinButton = document.getElementById('joinMismatchButton')
  const inviteParams = new URLSearchParams(window.location.search)
  const code = inviteParams.get('code')
  const range = inviteParams.get('range') || 'short_term'

  if (!code) {
    if (inviteStatus) {
      inviteStatus.textContent = 'This invite link is missing its code.'
    }
    return
  }

  const joinUrl = new URL('/', window.location.origin)
  joinUrl.searchParams.set('join', code)
  joinUrl.searchParams.set('range', range)

  inviteInput.value = joinUrl.href

  if (joinButton) joinButton.href = joinUrl.href

  if (copyButton) {
    copyButton.disabled = false
    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(inviteInput.value)
        if (copyStatus) copyStatus.textContent = 'Invite link copied.'
      } catch (error) {
        console.error(error)
        inviteInput.focus()
        inviteInput.select()
        if (copyStatus) {
          copyStatus.textContent =
            'Copy failed. Select and copy the link above.'
        }
      }
    })
  }

  async function checkInviteStatus () {
    try {
      const response = await fetch(
        `/api/mismatches/${encodeURIComponent(code)}`
      )
      const mismatch = await readResponse(response)

      if (mismatch.status === 'joined') {
        if (inviteStatus) {
          inviteStatus.textContent = `${
            mismatch.guestName || 'Your friend'
          } joined. Opening your comparison…`
        }

        window.location.replace(
          `/mismatch.html?code=${encodeURIComponent(
            code
          )}&role=owner&range=${encodeURIComponent(range)}`
        )
        return
      }

      if (inviteStatus) {
        inviteStatus.textContent =
          'Your comparison will appear here after your friend joins.'
      }

      window.setTimeout(checkInviteStatus, 1500)
    } catch (error) {
      console.error(error)
      if (inviteStatus) inviteStatus.textContent = error.message
      window.setTimeout(checkInviteStatus, 3000)
    }
  }

  checkInviteStatus()
}

const pageParams = new URLSearchParams(window.location.search)

if (loginButton && !(isCallbackPage && pageParams.has('code'))) {
  loginButton.addEventListener('click', startLogin)

  // Invite URLs start Spotify login as soon as the invitee opens them.
  if (pageParams.has('join')) startLogin()
}

finishLogin()
showDashboardData()
setupCreateMismatchButtons()
setupInvitePage()

const savedDashboardData = getSavedDashboardData()

if (
  document.getElementById('mismatchList') &&
  savedDashboardData?.profile?.id
) {
  window.setInterval(() => {
    if (!document.hidden) loadMismatchList(savedDashboardData.profile.id)
  }, 5000)
}
