import pool from '../config/database.js'
import { randomUUID } from 'node:crypto'
import { compatibilityScore, topGenres, trackKey } from './compatibility.js'
import { fillMissingGenres } from './musicbrainz.js'

function parseJson (value) {
  return typeof value === 'string' ? JSON.parse(value) : value
}

function itemKey (item) {
  return item.id || item.uri || item.name?.toLowerCase()
}

function uniqueFrom (first = [], second = [], keyFn = itemKey) {
  const secondKeys = new Set(second.map(keyFn))
  return first.filter(item => !secondKeys.has(keyFn(item)))
}

const validRanges = ['short_term', 'medium_term', 'long_term']

function getUserRange (user, range) {
  // Older rows may contain only one previously selected period.
  if (user.ranges?.[range]) return user.ranges[range]
  if (range === 'medium_term' && (user.tracks || user.artists)) {
    return { tracks: user.tracks || [], artists: user.artists || [] }
  }
  return { tracks: [], artists: [] }
}

export async function createMismatch (owner) {
  const code = randomUUID().replaceAll('-', '').slice(0, 10)

  await pool.query(
    `INSERT INTO mismatches (code, owner_json)
     VALUES ($1, $2::jsonb)`,
    [code, JSON.stringify(owner)]
  )

  return code
}

export async function getMismatch (code, requestedRange = 'short_term') {
  const { rows } = await pool.query(
    `SELECT code, owner_json, guest_json
     FROM mismatches
     WHERE code = $1`,
    [code]
  )

  if (rows.length === 0) return null

  const row = rows[0]
  const owner = parseJson(row.owner_json)
  const guest = row.guest_json ? parseJson(row.guest_json) : null
  const range = validRanges.includes(requestedRange)
    ? requestedRange
    : 'short_term'

  const ownerRange = getUserRange(owner, range)
  const guestRange = guest ? getUserRange(guest, range) : null

  // Spotify often sends artists with no genres, so fill them in from MusicBrainz.
  // Results are saved back to the row, so each artist is only looked up once.
  const ownerChanged = await fillMissingGenres(ownerRange.artists)
  const guestChanged = guestRange
    ? await fillMissingGenres(guestRange.artists)
    : false

  if (ownerChanged || guestChanged) {
    await pool.query(
      `UPDATE mismatches
       SET owner_json = $1::jsonb, guest_json = $2::jsonb
       WHERE code = $3`,
      [JSON.stringify(owner), guest ? JSON.stringify(guest) : null, row.code]
    )
  }

  return {
    code: row.code,
    timeRange: range,
    ownerName: owner.displayName,
    guestName: guest?.displayName ?? null,
    status: guest ? 'joined' : 'waiting',
    compatibility: guest ? compatibilityScore(ownerRange, guestRange) : null,
    ownerTopGenres: topGenres(ownerRange.artists, 10),
    guestTopGenres: guestRange ? topGenres(guestRange.artists, 10) : [],
    ownerUniqueTracks: guest
      ? uniqueFrom(ownerRange.tracks, guestRange.tracks, trackKey)
      : [],
    guestUniqueTracks: guest
      ? uniqueFrom(guestRange.tracks, ownerRange.tracks, trackKey)
      : [],
    ownerUniqueArtists: guest
      ? uniqueFrom(ownerRange.artists, guestRange.artists)
      : [],
    guestUniqueArtists: guest
      ? uniqueFrom(guestRange.artists, ownerRange.artists)
      : [],
    ownerSpotifyId: owner.spotifyId || null,
    guestSpotifyId: guest?.spotifyId || null
  }
}

export async function joinMismatch (code, guest) {
  const { rows } = await pool.query(
    `SELECT owner_json, guest_json
     FROM mismatches
     WHERE code = $1`,
    [code]
  )

  if (rows.length === 0) {
    return { error: 'not_found' }
  }

  const owner = parseJson(rows[0].owner_json)

  if (!owner.spotifyId || !guest.spotifyId) {
    return { error: 'spotify_id_required' }
  }

  if (String(owner.spotifyId) === String(guest.spotifyId)) {
    return { error: 'owner_cannot_join' }
  }

  if (rows[0].guest_json) {
    return { error: 'already_joined' }
  }

  const result = await pool.query(
    `UPDATE mismatches
     SET guest_json = $1::jsonb
     WHERE code = $2 AND guest_json IS NULL`,
    [JSON.stringify(guest), code]
  )

  if (result.rowCount === 1) {
    return { success: true }
  }

  return { error: 'already_joined' }
}

export async function listMismatchesForUser (spotifyId) {
  const { rows } = await pool.query(
    `SELECT code, owner_json, guest_json, created_at
     FROM mismatches
     WHERE owner_json ->> 'spotifyId' = $1
        OR guest_json ->> 'spotifyId' = $1
     ORDER BY created_at DESC`,
    [spotifyId]
  )

  return rows.map(row => {
    const owner = parseJson(row.owner_json)
    const guest = row.guest_json ? parseJson(row.guest_json) : null
    const isOwner = String(owner.spotifyId) === String(spotifyId)

    return {
      code: row.code,
      role: isOwner ? 'owner' : 'guest',
      ownerName: owner.displayName,
      guestName: guest?.displayName ?? null,
      status: guest ? 'joined' : 'waiting',
      createdAt: row.created_at
    }
  })
}

export async function deleteMismatch (code, spotifyId) {
  const result = await pool.query(
    `DELETE FROM mismatches
     WHERE code = $1
       AND owner_json ->> 'spotifyId' = $2`,
    [code, spotifyId]
  )

  return result.rowCount === 1 ? { success: true } : { error: 'not_found' }
}
