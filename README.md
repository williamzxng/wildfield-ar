# Wildfield AR

[**Open Wildfield AR on your phone**](https://williamzxng.github.io/wildfield-ar/) · [Gameplay preview](#gameplay-preview)

Wildfield AR is a browser-based catch encounter. Place Mossprout on the floor, grip a virtual ball with your hand, and flick it toward the creature. The challenge is joining two independent inputs: where the phone is in the room and what the player’s hand is doing.

**Stack** · React, TypeScript, Vite, Three.js, MediaPipe Hand Landmarker, WebXR, and the bundled 8th Wall camera-tracking engine.

## Try an encounter

1. On a compatible phone, open the HTTPS live site and tap **Place Mossprout**. Allow the camera and motion access when prompted.
2. Point at a well-lit, textured patch of floor and move slowly side to side. Tap **Place here** when the placement ring appears.
3. Grip the virtual ball, then flick and release toward Mossprout. Use **Track my hand** from the home screen to isolate the hand-tracking flow when debugging gestures.

## Build process

I wanted to pick up and throw a virtual ball with my actual hand. WebXR or the camera-based tracking path anchors Mossprout to the floor. MediaPipe estimates hand landmarks from camera frames, and the gesture code uses them to decide when the player has gripped, moved or released the ball.

Three.js draws the encounter in the tracked scene. While the ball is held, it follows the filtered hand position. On release, the game turns the measured motion into a launch and updates the flight and catch. The hand-only view lets me look at gesture tracking without setting up the floor encounter.

## What I learned

I learned to separate the phone's pose from the hand gesture. A drifting floor anchor and a flick that fails to register can feel like the same problem during play. Looking at floor placement, landmark tracking and throw rules separately makes it easier to find where the interaction breaks down.

## Gameplay preview

https://github.com/user-attachments/assets/4fb174a0-a3c0-48f5-a01e-cefa7a62d1d6

[Third-party notices](public/THIRD-PARTY-NOTICES.txt)

