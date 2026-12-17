import { Router } from "express";
import * as mismatchController from "../controllers/mismatchController.js";

const router = Router();

// Get all mismatches for a Spotify user.
router.get("/", mismatchController.list);

// Delete a mismatch. The controller checks that the requester owns it.
router.delete("/:code", mismatchController.remove);

// Create a mismatch.
router.post("/", mismatchController.create);

// Get one mismatch by its invite code.
router.get("/:code", mismatchController.get);

// Join a mismatch as the second user.
router.post("/:code/join", mismatchController.join);

export default router;