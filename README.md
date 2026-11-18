# Wildfield AR

Place Mossprout on the floor, pick up a red-and-white Poké Ball, and flick it toward the creature. The rear camera tracks the floor and your hand in the same encounter.

## Try it on Android

1. Open [Wildfield AR](https://wildfield-ar.fengzeng256869.chatgpt.site) in Android Chrome. Tap **Place Mossprout** and allow camera access. Aim at a textured patch of floor and tap **Place here** when the ring appears.
2. Reach over the ball and pinch or curl your fingers. The ball stays on its floor spot until you grasp it, then lifts into your palm. It turns with your wrist and stays attached when you adjust your grip.
3. You can turn your wrist to inspect the ball. To throw, open your fingers with a small forward flick toward Mossprout, even with your hand side-on. On a hit the ball opens, absorbs Mossprout, lands, and shakes. A successful catch leaves the ball closed on the ground as a few gold stars appear. A miss or escape gives you another try.
4. After a catch, tap **Catch another** to play again at the same spot. **Reposition** lets you choose a new floor location. **Track my hand** on the opening screen is a separate practice mode with one floating ball.

A normal hit with the standard ball has a 75% chance to catch Mossprout. A hit in the center raises that to 85%.

Android Chrome uses WebXR hit testing when available. Native floor tracking requires an ARCore-supported phone with Google Play Services for AR installed and enabled. If native startup fails, tapping **Place Mossprout** again starts a camera-based world tracking session. On mobile browsers without immersive AR the app tries this camera path directly. [Google's WebXR requirements](https://developers.google.com/ar/develop/webxr/requirements)

## How placement works

- The WebXR path waits for a stable, upward-facing plane below the phone. It places the model using an XR anchor where available, or a pose in the session's local reference space.
- The camera path loads the self-hosted 8th Wall engine on demand. It uses the tracked camera position, orientation, and projection for rendering. Placement requires surface or feature-point evidence near the ground.
- Once a floor target is confirmed, the ring holds its measured location for up to 600 ms across missed readings. You can tap during this window. Losing the tracked phone pose clears the target.
- Both paths hide the creature when the tracker reports a lost pose. Aim at the original patch to help the tracker recover. A blank or reflective floor can offer too few features. Try a rug or a well-lit area with a pattern.

## How hand tracking works

The native WebXR path requests optional passthrough camera access. It samples the AR view's camera texture before drawing Mossprout. If the browser withholds that texture, the app offers to switch to the camera-based tracker. Switching starts a new session and requires placing Mossprout again. [WebXR Raw Camera Access](https://immersive-web.github.io/raw-camera-access/)

The direct hand camera samples the visible crop when the browser presents a new video frame. If presentation callbacks stop, it checks the video playback counter for fresh frames. The camera-based floor tracker samples the upright camera image before drawing the creature. A dedicated worker runs the self-hosted MediaPipe Hand Landmarker with CPU inference by default. This keeps inference off the main thread and leaves the GPU available for drawing. Camera images are processed locally.

Tap the hand status at the top of the camera view to see how many hand poses the detector finds per second and how often the glove updates. The panel also shows the camera dimensions, active detector, and reference hand test result. **Copy report** copies those readings locally for troubleshooting. The app uses an included reference hand image to check a detector that repeatedly misses and can switch to CPU inference when the check fails.

Image-space landmarks keep the white glove registered to the visible hand. Relative depth from the world landmarks drives wrist orientation and finger flexion. The glove animates between camera observations. The rig uses the WebXR generic hand as a reference for joint proportions and deformation. [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) · [WebXR hand model reference](https://developers.meta.com/vr/documentation/web/webxr-hands/)

The wrist and knuckles position the ball in the palm. You can turn a cupped hand edge-on to inspect it. Push the hand forward and open your fingers to throw, even while the wrist is tilted. The throw detector uses camera observations on either side of the opening so the push and release can land on consecutive frames. Briefly losing sight of the fingers preserves the grip. Sustained hand loss returns the ball to the floor.

## Development

Use Node.js 22.13 or later. Install dependencies and start the development server with

```sh
npm ci
npm run dev
```

Desktop localhost supports development. A phone needs a secure origin. For Android USB debugging, run `adb reverse tcp:5173 tcp:5173` and open `http://localhost:5173` on the phone. For a trusted LAN TLS certificate, set `WILDFIELD_TLS_CERT` and `WILDFIELD_TLS_KEY` to the certificate and key paths before starting Vite.

```sh
npm test
npm run build
npm run preview
```

The production build type-checks the app and writes the static site to `dist/`. Deploy the entire directory at the root of an HTTPS origin, including `ar-engine/`, `vision/`, `hand_landmarker.task`, the hashed worker and SDK assets, and `THIRD-PARTY-NOTICES.txt`. Serve JavaScript modules as JavaScript and WASM as `application/wasm`.

The placement interface lives in `src/App.tsx`. The tracking drivers, grip recognition and anchored encounter live in `src/ar/`. The shared throw physics, capture probabilities and shake sequence live in `src/game/encounter.ts`.

## Device checks

Check camera permission denial, leaving and restarting AR, placement on textured flooring, and reacquiring the same spot after looking away. Test hand entry, finger bends, motion across the screen, and removal while Mossprout stays anchored. Automated tests use simulated poses and recorded hand imagery. Drift, frame rate and tracking latency on a particular phone need a physical-device check.
