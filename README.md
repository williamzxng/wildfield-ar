# Wildfield AR

[**Open Wildfield AR on your phone**](https://williamzxng.github.io/wildfield-ar/) · [Gameplay preview](#gameplay-preview)

Wildfield AR is a browser-based catch encounter. Place Mossprout on the floor, grip a virtual ball with your hand, and flick it toward the creature. The challenge is joining two independent inputs: where the phone is in the room and what the player’s hand is doing.

**Stack** · React, TypeScript, Vite, Three.js, MediaPipe Hand Landmarker, WebXR, and the bundled 8th Wall camera-tracking engine.

## Try an encounter

1. On a compatible phone, open the HTTPS live site and tap **Place Mossprout**. Allow the camera and motion access when prompted.
2. Point at a well-lit, textured patch of floor and move slowly side to side. Tap **Place here** when the placement ring appears.
3. Grip the virtual ball, then flick and release toward Mossprout. Use **Track my hand** from the home screen to isolate the hand-tracking flow when debugging gestures.

## How tracking and gameplay fit together

1. **Choose a tracking session.** React owns the permission and session UI. The app checks for immersive WebXR support and can use the camera-based 8th Wall path on devices without native floor tracking. Each driver owns its camera or XR lifecycle and reports status back to the UI.
2. **Place the encounter in the scene.** The floor session estimates an anchor and asks the player to confirm it. The Three.js view uses the tracked pose so the target stays tied to that patch of floor as the phone moves.
3. **Turn landmarks into a throw.** The hand model runs on camera frames in the browser. Gesture code turns the landmark stream into grip, hand motion, and release signals. The held ball follows the filtered hand position. On release, the game constructs a launch from the measured motion and updates the encounter along the resulting trajectory.
4. **Keep encounter rules testable.** Launch calculation, flight, and catch outcomes live separately from the floor and camera drivers. Automated tests can feed the logic deterministic inputs. Tracking quality and true hand-to-ball latency still need hardware checks.

## Find your way around the code

| File | Responsibility |
| --- | --- |
| [src/App.tsx](src/App.tsx) | React UI, driver selection, tracking status, and session cleanup |
| [src/ar/NativeFloorAR.ts](src/ar/NativeFloorAR.ts) and [CameraFloorAR.ts](src/ar/CameraFloorAR.ts) | WebXR and camera-based floor sessions |
| [src/ar/HandCamera.ts](src/ar/HandCamera.ts), [src/input/hand.ts](src/input/hand.ts), and [handWorker.js](src/ar/handWorker.js) | Hand-only view, model integration, and worker inference |
| [src/ar/handGrip.ts](src/ar/handGrip.ts) and [forwardFlick.ts](src/ar/forwardFlick.ts) | Grip and forward-flick interpretation |
| [src/game/encounter.ts](src/game/encounter.ts) | Throw classification, trajectory, and catch rules |

## Run, build, and debug

Use Node.js 22 and a current browser. From the repository root:

```sh
npm ci
npm run dev
```

Use the printed Vite URL for desktop UI work. In a separate shell, run `npm test` for automated checks and `npm run build` for the production build. For a phone test, use the live HTTPS site or serve your development build over HTTPS. A plain HTTP LAN address may block camera and motion APIs. The [Pages workflow](.github/workflows/pages.yml) publishes from `master` and applies the `/wildfield-ar/` prefix to model, tracking runtime, and other root-relative asset URLs. See [third-party notices](public/THIRD-PARTY-NOTICES.txt) before redistributing the bundled assets.

On a compatible phone, check floor acquisition, anchor stability, grip, release, and reset. If tracking fails, verify permissions and model/engine requests in the browser before tuning thresholds.

## Gameplay preview

[![Wildfield AR gameplay preview](https://pbs.twimg.com/amplify_video_thumb/2123815909739634688/img/0qKF6YSOg0omFN4q.jpg)](https://x.com/willz4400/status/2123817364907229393)

[Watch the original recording on X](https://x.com/willz4400/status/2123817364907229393).
