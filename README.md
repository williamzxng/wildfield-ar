# Wildfield AR

[Open Wildfield AR on your phone](https://williamzxng.github.io/wildfield-ar/) · [Watch the demo clip on X](https://x.com/willz4400/status/2123817364907229393)

Place Mossprout on your floor, pick up a virtual Poké Ball with your hand, and flick it toward the creature. Allow camera and motion access, aim at a well-lit patch of textured floor, and tap **Place here** when the ring appears.

## How it works

Three.js draws Mossprout from the phone camera’s point of view. WebXR or the bundled 8th Wall engine tracks the floor so the creature stays put as you move. MediaPipe tracks your fingers so the ball can follow your grip and release when you throw. The tracking code is in `src/ar/` and `src/input/`.

The GitHub Pages build prefixes the tracking assets with `/wildfield-ar/` so the bundled engine can find them on the deployed site.

## Run locally

```sh
npm ci
npm run dev
```

Use the HTTPS live link for camera testing on a phone. [Third-party software notices](public/THIRD-PARTY-NOTICES.txt).
