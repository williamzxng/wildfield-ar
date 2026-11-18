import { createBall, type BallTier } from "../game/models";

/** Four mobile draws: one inner seed and three independently opening husks. */
export function createFieldBall(kind: BallTier) {
  return createBall(kind, true);
}
