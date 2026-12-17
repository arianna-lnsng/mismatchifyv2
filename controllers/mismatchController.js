import * as mismatchModel from '../models/mismatchModel.js'

function validUser (user) {
  const ranges = ['short_term', 'medium_term', 'long_term']

  return (
    user &&
    typeof user.spotifyId === 'string' &&
    user.spotifyId.length > 0 &&
    typeof user.displayName === 'string' &&
    user.ranges &&
    ranges.every(
      range =>
        Array.isArray(user.ranges[range]?.tracks) &&
        Array.isArray(user.ranges[range]?.artists)
    )
  )
}

export async function create (req, res) {
  const owner = req.body

  if (!validUser(owner)) {
    return res.status(400).json({
      error:
        'Send spotifyId, displayName, and tracks and artists for all three time ranges.'
    })
  }

  try {
    const code = await mismatchModel.createMismatch(owner)
    return res.status(201).json({ code })
  } catch (error) {
    console.error('Create mismatch failed:', error)
    return res.status(500).json({
      error: 'Could not create the mismatch.'
    })
  }
}

export async function get (req, res) {
  try {
    const mismatch = await mismatchModel.getMismatch(
      req.params.code,
      req.query.range
    )

    if (!mismatch) {
      return res.status(404).json({
        error: 'Mismatch not found.'
      })
    }

    return res.json(mismatch)
  } catch (error) {
    console.error('Get mismatch failed:', error)
    return res.status(500).json({
      error: 'Could not load the mismatch.'
    })
  }
}

export async function join (req, res) {
  const guest = req.body

  if (!validUser(guest)) {
    return res.status(400).json({
      error:
        'Send spotifyId, displayName, and tracks and artists for all three time ranges.'
    })
  }

  try {
    const result = await mismatchModel.joinMismatch(req.params.code, guest)

    if (result.error === 'not_found') {
      return res.status(404).json({
        error: 'Mismatch not found.'
      })
    }

    if (result.error === 'owner_cannot_join') {
      return res.status(409).json({
        error:
          'You created this mismatch. Send the invite link to someone else to join.'
      })
    }

    if (result.error === 'spotify_id_required') {
      return res.status(409).json({
        error:
          'This invite is too old to verify its owner. Create a new mismatch and share its invite link.'
      })
    }

    if (result.error === 'already_joined') {
      return res.status(409).json({
        error: 'This mismatch already has a guest.'
      })
    }

    return res.json({ success: true })
  } catch (error) {
    console.error('Join mismatch failed:', error)
    return res.status(500).json({
      error: 'Could not join the mismatch.'
    })
  }
}

export async function list (req, res) {
  const spotifyId = req.query.spotifyId

  if (typeof spotifyId !== 'string' || !spotifyId.trim()) {
    return res.status(400).json({ error: 'Spotify ID is required.' })
  }

  try {
    const mismatches = await mismatchModel.listMismatchesForUser(spotifyId)

    return res.json({ mismatches })
  } catch (error) {
    console.error('List mismatches failed:', error)
    return res.status(500).json({ error: 'Could not load mismatches.' })
  }
}

export async function remove(req, res) {
  const spotifyId = req.body?.spotifyId;

  if (typeof spotifyId !== "string" || !spotifyId.trim()) {
    return res.status(400).json({ error: "Spotify ID is required." });
  }

  try {
    const result = await mismatchModel.deleteMismatch(
      req.params.code,
      spotifyId
    );

    if (result.error === "not_found") {
      return res.status(404).json({
        error: "Mismatch not found or you do not own it."
      });
    }

    return res.status(204).end();
  } catch (error) {
    console.error("Delete mismatch failed:", error);
    return res.status(500).json({
      error: "Could not delete the mismatch."
    });
  }
}