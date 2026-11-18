# Wildfield AR

Catch Mossprout, an original animated woodland creature, with a physical pinch and flick or a touchscreen swipe. Wildfield is a static React, TypeScript, Vite, and Three.js application. The capture simulation runs locally, including hand inference. Players need no account, API key, backend, or native app.

## Run locally

Use Node.js 22.13 or newer with npm. From this directory, run

```sh
npm ci
npm run dev
```

Open the local address Vite prints. The game requests the camera on entry. For a desktop practice encounter, dismiss the permission prompt and use the grove. Click a ball in the wheel, then drag the equipped ball toward Mossprout and release while moving.

For a repeatable test, open **Encounter settings → Developer tools**, choose **Force success** or **Force escape**, then **Simulate throw**. **Restart encounter** restores the wheel and recenters the creature.

## Play on a smartphone

1. Open the HTTPS link in Safari or Chrome and allow camera access. Point the rear camera at a textured patch of floor. Mossprout appears automatically.
2. Move your free hand into the rear camera view. A cursor follows your fingers. Move left or right to highlight a ball in the wheel, then pinch your thumb and index finger. The wheel closes and the ball follows your pinch.
3. Flick toward Mossprout and open your fingers while moving. To throw with touch, tap a ball in the wheel, then swipe the equipped ball up toward the creature. Touch works while hand tracking is enabled.
4. After a miss or escape, the equipped ball returns. Use the wheel icon to change balls. After a catch, tap **New encounter**.
5. On compatible phones, open **Encounter settings → Ground placement → Start surface tracking** for WebXR placement. A stable horizontal hit spawns Mossprout, or you can tap a valid reticle to place it immediately. Immersive mode uses touch.
6. **Switch to practice** stops the camera. The gear menu also contains sound, hand landmarks, sensitivity, placement adjustments, and live statistics.

### Test on a phone without a hosting account

- **Android over USB.** With Android platform tools, an authorized debugging connection, and the dev server on port 5173, run `adb reverse tcp:5173 tcp:5173`. Open `http://localhost:5173` in the phone’s Chrome browser. Chrome DevTools port forwarding offers another local option. [Chrome port forwarding guide](https://developer.chrome.com/docs/devtools/remote-debugging/local-server)
- **iOS or Android over Wi-Fi.** For local TLS, supply a certificate valid for the development machine’s LAN hostname or IP and trusted by the phone. Set `WILDFIELD_TLS_CERT` and `WILDFIELD_TLS_KEY` to the certificate and private-key file paths outside the project. Restart `npm run dev` and open the HTTPS network address. Plain HTTP on a LAN IP supports the practice view. Camera permission requires a secure context. [Camera security requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#security)

## Build and deployment

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

Deploy the contents of **dist/** at the root of an HTTPS origin. For Vercel or Netlify, select the Vite preset, install with `npm ci`, build with `npm run build`, and publish `dist`. Include the model, fonts, images, and the entire `vision/` directory. Serve `.wasm` as `application/wasm`. The first activation of hand tracking loads the packaged model and the compatible WASM variant from the same origin. No CDN connection is needed during play. [Vite static deployment guide](https://vite.dev/guide/static-deploy.html)

## Capabilities and approximations

| Mode | Placement and input |
| --- | --- |
| Practice | The illustrated grove is a static background. The creature, ball, shadows, rings, particles, and projectile are rendered in a shared 3D scene. Mouse and touch use the same throw recognizer. |
| Camera AR | One unmirrored camera feed supplies both the backdrop and MediaPipe. A local image tracker follows textured patches near the feet during small camera movements. It estimates image translation. On featureless floors or after large movements, use Restart encounter to recenter. Metric depth, room-scale world anchoring, and occlusion require additional device capabilities. |
| Spatial AR | A real WebXR hit test finds a horizontal surface. Placement follows an XR anchor when available or a position in the session's local reference space. Touch throws use the current XR camera pose. Placement lasts for the active session. |

**iPhone Safari.** Use camera AR with hand tracking or touch. The video element is muted and plays inline. The app checks immersive support at runtime. [WebKit media capture](https://webkit.org/blog/7763/a-closer-look-into-webrtc/) · [WebXR compatibility data](https://github.com/mdn/browser-compat-data/blob/main/api/XRSystem.json)

**Android Chrome.** Camera AR works with permission and supported hardware. Immersive AR additionally requires a compatible ARCore device, Google Play Services for AR, and a browser that grants the requested hit-test feature. Session startup errors return the player to the conventional view. [ARCore WebXR requirements](https://developers.google.com/ar/develop/webxr/requirements)

**Hand tracking.** MediaPipe supplies 21 image landmarks and handedness classification. The debug confidence value is the handedness score. Inference runs on the visible camera crop. The tracker measures fingertip separation relative to palm size and uses a short confirmation period to reject noisy pinches. The engine intersects that screen ray with a camera-relative holding plane. Throw speed is expressed in virtual units. Physical hand depth and real-world launch velocity are approximations. [Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) · [Web platform requirements](https://developers.google.com/edge/mediapipe/solutions/setup_web)

Immersive WebXR camera pixels require a separate optional raw-camera capability. The game releases ordinary video capture before entering immersive AR and uses the hand tracker only with ordinary camera video. [WebXR raw camera access specification](https://immersive-web.github.io/raw-camera-access/)

## Implementation

- **src/game/encounter.ts** defines the state machine, rolling gesture classifier, gravity, lateral acceleration, swept 3D collision against the creature, ground impacts, and capture rules. Hit resolution samples the result once and chooses the escape shake.
- **src/game/runtime.ts** accepts touch, hand, and simulation input. It projects input into scene coordinates, steps physics in small increments, renders the active state, and handles resize, visibility, and WebGL context recovery.
- **src/game/models.ts** builds the articulated creature and capture balls from meshes. Selector portraits are renders of the same models.
- **src/game/effects.ts** implements particle trails, absorption, shake sounds, and contact shadows. **src/game/xr.ts** manages surface detection and placement.
- **src/input/** manages camera resources, hand inference, pinch transitions, and cancellation. **src/components/** and **src/App.tsx** provide the field HUD, selection, accessibility, and test controls.

| Capture ball | Base chance |
| --- | ---: |
| Standard | 45% |
| Advanced | 65% |
| Premium | 85% |

A curve adds 10 percentage points, a fast throw adds 5, and a center hit adds 10. The default maximum is 95%. Edit `captureRules` to tune the probabilities independently of animation.

`pinchSettings` controls fingertip separation, release hysteresis, smoothing, and lost-hand timing. `throwThresholds` controls minimum travel and the speed bands. Both input modes feed the same throw classifier. When an immersive device omits DOM overlays, its native select action places the creature and then performs centered practice throws with the previously selected ball.

## Device acceptance checks

Run the following checks on the intended phone after deployment. Desktop automation cannot establish tracking latency, thermal performance, or anchor stability on that device.

- Try permission denial, camera interruption, a portrait-to-landscape rotation, and switching between camera and practice.
- Enable **Show hand landmarks**. Verify registration at the edges of the cropped preview, then hold a pinch, move, and release. Remove a held hand from view to check cancellation.
- Try gentle, fast, curved, and deliberately wide throws. Confirm that a miss bounces and resets. Use the forced outcomes to inspect the complete capture and escape animations.
- On supported hardware, place Mossprout with Spatial AR and walk around it. Exit the session and confirm camera controls resume.
- Enable live statistics and measure frame rate on the actual device with hand tracking enabled.

## Assets

Mossprout, the capture-ball meshes, the generated grove illustration, and synthesized sounds were made for this prototype. The local hand model is Google's versioned float16 Hand Landmarker bundle. [Model download](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) · [Model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Hand%20Tracking%20%28Lite_Full%29%20with%20Fairness%20Oct%202021.pdf)

The shipped distribution includes the library and font licenses in `THIRD-PARTY-NOTICES.txt`.
