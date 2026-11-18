# Wildfield AR

Place Mossprout, an animated woodland creature, on the floor and see your wrist and finger joints move in the camera view. Both trackers use the phone's rear camera.

## Try it on Android

1. Open [Wildfield AR](https://wildfield-ar.fengzeng256869.chatgpt.site) directly in Chrome. Tap **Start AR** and allow the requested access.
2. Aim at a well-lit, textured patch of floor. Move the phone slowly from side to side, then hold the target steady. A ring marks a detected surface.
3. Tap **Place here**. Step sideways, walk a little closer, and look away and back. Mossprout should stay on the same patch and get larger as you approach.
4. Bring one hand in front of the rear camera, spread your fingers, then curl them. The lines connect 21 landmarks across the wrist, palm, and five fingers. Move the hand out of frame to clear them.
5. Tap **Reposition** to choose a new spot or **End AR** to close the camera. Placement lasts for the current session.

Android Chrome uses WebXR hit testing when available. Native tracking requires an ARCore-supported phone with Google Play Services for AR installed and enabled. The browser checks support on entry. If native startup fails, **Use camera tracking** starts a separate camera-based world tracking session. On mobile browsers without immersive AR the app tries this camera path directly. [Google's WebXR requirements](https://developers.google.com/ar/develop/webxr/requirements)

## How placement works

- The WebXR path waits for a stable, upward-facing plane below the phone. It places the model using an XR anchor where available, or a pose in the session's local reference space.
- The camera path loads the self-hosted 8th Wall engine on demand. It uses the tracked camera position, orientation, and projection for rendering. Placement requires surface or feature-point evidence near the ground.
- Once a floor target is confirmed, the ring holds its measured location for up to 600 ms across missed readings. You can tap during this window. Losing the tracked phone pose clears the target.
- Both paths hide the creature when the tracker reports a lost pose. Aim at the original patch to help the tracker recover. A blank or reflective floor can offer too few features. Try a rug or a well-lit area with a pattern.

## How hand tracking works

The native WebXR path requests optional passthrough camera access. It samples the AR view's camera texture before drawing Mossprout. If the browser withholds that texture, the app offers to switch to the camera-based tracker. Switching starts a new session and requires placing Mossprout again. [WebXR Raw Camera Access](https://immersive-web.github.io/raw-camera-access/)

The camera-based path samples the upright camera image immediately before drawing the 3D scene. A dedicated worker runs the self-hosted MediaPipe Hand Landmarker and sends normalized joints back for drawing. Tracking starts with AR and works while scanning as well as after placement. Camera images are processed locally.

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

The placement interface lives in `src/App.tsx`. The tracking drivers and shared floor model live in `src/ar/`. The earlier capture prototype remains in `src/game/` and `src/input/` for the next stage.

## Device checks

Check camera permission denial, leaving and restarting AR, placement on textured flooring, and reacquiring the same spot after looking away. Test hand entry, finger bends, motion across the screen, and removal while Mossprout stays anchored. Automated tests use simulated poses and recorded hand imagery. Drift, frame rate and tracking latency on a particular phone need a physical-device check.
