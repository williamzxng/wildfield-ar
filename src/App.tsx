import { useEffect, useRef, useState } from "react";
import { Scan, Target, X } from "lucide-react";
import { GameRuntime, type GameSnapshot } from "./game/runtime";
import type { BallKind, ForceResult } from "./game/encounter";
import { CameraFeed } from "./input/camera";
import type { HandStatus, HandTracker } from "./input/hand";
import { followFloor } from "./input/floor";
import { drawLandmarks } from "./components/landmarks";
import { EncounterView } from "./components/EncounterView";
import { Dialog } from "./components/Dialog";

type Mode = "touch" | "hand";
type CameraState = "requesting" | "live" | "blocked" | "practice";
const initial: GameSnapshot = {
  phase: "ready",
  kind: "standard",
  style: null,
  speed: 0,
  position: [0, 0, 0],
  velocity: [0, 0, 0],
  collision: "none",
  probability: null,
  shake: 0,
  fps: 0,
  xr: false,
};
const phaseText = {
  ready: "Ready to throw",
  held: "Ball held",
  thrown: "Ball in flight",
  missed: "Missed! Try again",
  impact: "Direct hit!",
  absorbing: "Absorbing",
  landing: "Ball landing",
  shaking: "Capture in progress",
  success: "Creature Captured!",
  escaped: "Oh no! It escaped!",
  placing: "Tap a detected floor to place Mossprout",
};
const vec = (v: number[]) => v.map((n) => n.toFixed(2)).join(", ");

function Toggle({
  label,
  value,
  change,
}: {
  label: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}

export default function App() {
  const [snap, setSnap] = useState<GameSnapshot>(initial);
  const [cameraState, setCameraState] = useState<CameraState>("requesting");
  const [cameraIssue, setCameraIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState<Mode>("hand");
  const [wheel, setWheel] = useState(true);
  const [hand, setHand] = useState<HandStatus | null>(null);
  const [trackingLoad, setTrackingLoad] = useState(false);
  const [panel, setPanel] = useState<"settings" | null>(null);
  const [supportedXR, setSupportedXR] = useState(false);
  const [sound, setSound] = useState(true);
  const [preview, setPreview] = useState(false);
  const [debug, setDebug] = useState(false);
  const [landmarks, setLandmarks] = useState(false);
  const [scale, setScale] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [sensitivity, setSensitivity] = useState(1);
  const [force, setForce] = useState<ForceResult>("auto");
  const [sceneFailed, setSceneFailed] = useState(false);
  const [floorGeneration, reseedFloor] = useState(0);
  const [hovered, setHovered] = useState<BallKind | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const sceneHost = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const skeleton = useRef<HTMLCanvasElement>(null);
  const game = useRef<GameRuntime | null>(null);
  const camera = useRef<CameraFeed | null>(null);
  const tracker = useRef<HandTracker | null>(null);
  const operation = useRef(0);
  const flags = useRef({
    wheel,
    panel,
    landmarks,
    sensitivity,
    phase: snap.phase,
  });
  flags.current = { wheel, panel, landmarks, sensitivity, phase: snap.phase };
  const live = cameraState === "live";
  const interactive = snap.phase === "ready" || snap.phase === "held";
  const viewMode = snap.xr ? "WebXR" : live ? "Camera" : "Practice";

  function setWheelOpen(open: boolean) {
    flags.current.wheel = open;
    game.current?.configure({ armed: !open });
    setWheel(open);
    setHovered(null);
  }
  function choose(kind: BallKind) {
    const phase = flags.current.phase;
    if (phase !== "ready" && phase !== "held") return;
    game.current?.select(kind);
    setWheelOpen(false);
  }
  function wheelChoice(x: number, y: number): BallKind | null {
    const bounds = sceneHost.current?.getBoundingClientRect();
    if (!bounds) return null;
    const px = bounds.left + x * bounds.width,
      py = bounds.top + y * bounds.height;
    let closest: BallKind | null = null,
      distance = Infinity;
    for (const button of root.current?.querySelectorAll<HTMLElement>(
      "[data-wheel-ball]",
    ) ?? []) {
      const b = button.getBoundingClientRect();
      if (!b.width) continue;
      const kind = button.dataset.wheelBall as BallKind;
      if (px >= b.left && px <= b.right && py >= b.top && py <= b.bottom)
        return kind;
      const dx = Math.abs(px - (b.left + b.width / 2));
      if (dx < distance) {
        closest = kind;
        distance = dx;
      }
    }
    return closest;
  }
  function practice() {
    operation.current++;
    camera.current?.stop();
    setCameraState("practice");
    setMode("touch");
    setNotice("");
    setCameraIssue("");
    game.current?.clearFloorSample();
    game.current?.cancel();
  }
  async function cameraOn() {
    const op = ++operation.current;
    setCameraState("requesting");
    setNotice("");
    setCameraIssue("");
    try {
      await camera.current!.start();
      if (op !== operation.current) return;
      setMode("hand");
      setCameraState("live");
    } catch (e) {
      if (op !== operation.current) return;
      setCameraState("blocked");
      setMode("touch");
      setCameraIssue(
        e instanceof Error ? e.message : "The camera could not start.",
      );
    }
  }
  function reset() {
    game.current?.reset();
    game.current?.clearFloorSample();
    reseedFloor((n) => n + 1);
    setWheelOpen(true);
    setNotice("");
  }
  function selectMode(next: Mode) {
    game.current?.cancel();
    if (next === "hand" && !live) {
      void cameraOn();
      setPanel(null);
      return;
    }
    setMode(next);
    setNotice("");
  }
  useEffect(() => {
    const feed = new CameraFeed(video.current!, (message) => {
      operation.current++;
      setCameraState("blocked");
      setCameraIssue(message);
      setMode("touch");
    });
    camera.current = feed;
    try {
      game.current = new GameRuntime(sceneHost.current!, setSnap);
      game.current.configure({ armed: false });
    } catch {
      setSceneFailed(true);
    }
    navigator.xr
      ?.isSessionSupported("immersive-ar")
      .then(setSupportedXR)
      .catch(() => {});
    void cameraOn();
    const leave = () => {
      operation.current++;
      feed.stop();
      setCameraState("practice");
      setMode("touch");
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) void cameraOn();
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", resume);
    return () => {
      operation.current++;
      feed.stop();
      game.current?.dispose();
      game.current = null;
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", resume);
    };
  }, []);
  useEffect(() => {
    game.current?.configure({
      sound,
      preview,
      scale,
      offsetX,
      offsetY,
      force,
      sensitivity,
    });
    if (tracker.current) tracker.current.sensitivity = sensitivity;
  }, [sound, preview, scale, offsetX, offsetY, force, sensitivity]);
  useEffect(() => {
    const runtime = game.current;
    if (!live || snap.xr || !runtime) return;
    return followFloor(
      video.current!,
      sceneHost.current!,
      () => runtime.floorSample(),
      (x, y) => runtime.setFloorSample(x, y),
    );
  }, [live, snap.xr, floorGeneration, scale, offsetX, offsetY]);
  useEffect(() => {
    if (!live || mode !== "hand" || snap.xr) return;
    let disposed = false,
      instance: HandTracker | undefined;
    const fail = (message: string) => {
      if (!disposed) {
        setNotice(message + " You can tap and swipe to throw.");
        setMode("touch");
      }
    };
    setTrackingLoad(true);
    void (async () => {
      const { HandTracker } = await import("./input/hand");
      if (disposed) return;
      instance = new HandTracker(
        video.current!,
        {
          grab: (x, y, t, angle) => {
            if (flags.current.panel) return;
            if (flags.current.wheel) {
              const kind = wheelChoice(x, y);
              if (!kind) return;
              choose(kind);
            }
            game.current?.grab(x, y, t, angle);
          },
          move: (...p) => {
            if (!flags.current.panel && !flags.current.wheel)
              game.current?.move(...p);
          },
          release: (...p) => {
            if (!flags.current.panel && !flags.current.wheel)
              game.current?.release(...p);
          },
          cancel: () => game.current?.cancelHand(),
          update: (status) => {
            if (disposed) return;
            setHand(status);
            if (flags.current.wheel && status.detected) {
              const [a, b] = [status.points[4], status.points[8]];
              setHovered(wheelChoice((a.x + b.x) / 2, (a.y + b.y) / 2));
            } else setHovered(null);
            if (flags.current.landmarks && skeleton.current)
              drawLandmarks(skeleton.current, status.points, status.pinch);
          },
          error: fail,
        },
        sceneHost.current!,
      );
      tracker.current = instance;
      instance.sensitivity = flags.current.sensitivity;
      await instance.start();
    })()
      .catch((e) =>
        fail(e instanceof Error ? e.message : "Hand tracking could not start."),
      )
      .finally(() => {
        if (!disposed) setTrackingLoad(false);
      });
    return () => {
      disposed = true;
      instance?.stop();
      tracker.current = null;
      game.current?.cancelHand();
      setHand(null);
      setHovered(null);
      setTrackingLoad(false);
    };
  }, [live, mode, snap.xr]);
  useEffect(() => {
    if (panel) game.current?.cancel();
  }, [panel]);

  async function enterXR() {
    const wasLive = live;
    practice();
    setPanel(null);
    setWheelOpen(true);
    let restored = false;
    const restore = () => {
      if (wasLive && !restored) {
        restored = true;
        return cameraOn();
      }
    };
    try {
      await game.current!.enterXR(root.current!, () => {
        void restore();
      });
    } catch (e) {
      await restore();
      setNotice(
        e instanceof Error ? e.message : "Surface tracking could not start.",
      );
    }
  }
  const cursor = hand?.detected
    ? {
        x: (hand.points[4].x + hand.points[8].x) / 2,
        y: (hand.points[4].y + hand.points[8].y) / 2,
        pinch: hand.pinch,
      }
    : null;
  let message = phaseText[snap.phase];
  if (snap.phase === "placing") message = "Point your camera at a level floor";
  if (snap.phase === "ready") {
    if (trackingLoad) message = "Starting hand tracking · tap to play";
    else if (wheel)
      message = cursor
        ? "Move to choose · pinch to grab"
        : "Tap a ball to pick it up";
    else
      message =
        mode === "hand"
          ? "Pinch to hold · flick to throw"
          : "Swipe the ball toward Mossprout";
  }
  if (snap.phase === "held") message = "Flick toward Mossprout and release";
  if (snap.phase === "shaking") message = `Shake ${snap.shake} of 3`;
  if (snap.phase === "thrown" && snap.style)
    message = snap.style[0].toUpperCase() + snap.style.slice(1) + " throw";
  return (
    <div ref={root} className="game-root">
      <EncounterView
        videoRef={video}
        sceneRef={sceneHost}
        overlayRef={skeleton}
        cameraState={cameraState}
        xr={snap.xr}
        wheelOpen={wheel && interactive}
        selected={snap.kind}
        phase={snap.phase}
        message={message}
        notice={
          sceneFailed
            ? "The 3D renderer could not start. Reload in Safari or Chrome."
            : notice || cameraIssue
        }
        input={mode}
        handCursor={panel ? null : cursor}
        hovered={hovered}
        showLandmarks={landmarks && mode === "hand"}
        onChoose={choose}
        onWheel={() => {
          game.current?.cancel();
          setWheelOpen(true);
        }}
        onCamera={() => void cameraOn()}
        onPractice={practice}
        onReset={reset}
        onSettings={() => setPanel("settings")}
        onDismissNotice={() => {
          setNotice("");
          setCameraIssue("");
        }}
      />
      {panel === "settings" && (
        <Dialog title="Encounter settings" onClose={() => setPanel(null)}>
          <div className="settings-body">
            <label className="toggle-row">
              Input
              <select
                value={mode}
                disabled={snap.xr}
                onChange={(e) => selectMode(e.target.value as Mode)}
              >
                <option value="touch">Touch</option>
                <option value="hand">Hand + touch</option>
              </select>
            </label>
            <p>
              Point the rear camera toward the floor. Move your hand sideways to
              highlight a ball, then pinch to pick it up. Flick toward Mossprout
              and open your fingers to throw. You can also tap a ball and swipe.
            </p>
            <button
              className="secondary"
              onClick={() => {
                setPanel(null);
                snap.xr
                  ? void game.current?.endXR()
                  : live
                    ? practice()
                    : void cameraOn();
              }}
            >
              {snap.xr
                ? "Leave surface tracking"
                : live
                  ? "Switch to practice"
                  : "Start camera"}
            </button>
            <Toggle label="Sound effects" value={sound} change={setSound} />
            <Toggle
              label="Trajectory preview"
              value={preview}
              change={setPreview}
            />
            <Toggle
              label="Show hand landmarks"
              value={landmarks}
              change={setLandmarks}
            />
            <label className="range-row">
              Gesture sensitivity
              <input
                type="range"
                min=".65"
                max="1.5"
                step=".05"
                value={sensitivity}
                onChange={(e) => setSensitivity(+e.target.value)}
              />
            </label>
            <details>
              <summary>Ground placement</summary>
              <p>
                Camera mode follows visible floor texture during small
                movements. A patterned floor works best. Surface tracking uses
                WebXR on supported phones.
              </p>
              {(
                [
                  ["Size", scale, setScale, 0.65, 1.35],
                  ["Horizontal", offsetX, setOffsetX, -1.2, 1.2],
                  ["Vertical", offsetY, setOffsetY, -0.6, 0.6],
                ] as const
              ).map(([label, value, update, min, max]) => (
                <label className="range-row" key={label}>
                  {label}
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step=".05"
                    value={value}
                    onChange={(e) => update(+e.target.value)}
                  />
                </label>
              ))}
              {supportedXR && (
                <button className="secondary" onClick={() => void enterXR()}>
                  <Scan />
                  Start surface tracking
                </button>
              )}
            </details>
            <button
              className="secondary"
              onClick={() => {
                setPanel(null);
                reset();
              }}
            >
              Restart encounter
            </button>
            <details>
              <summary>Developer tools</summary>
              <Toggle
                label="Show live statistics"
                value={debug}
                change={setDebug}
              />
              <label className="toggle-row">
                Capture outcome
                <select
                  value={force}
                  onChange={(e) => setForce(e.target.value as ForceResult)}
                >
                  <option value="auto">Probability</option>
                  <option value="success">Force success</option>
                  <option value="failure">Force escape</option>
                </select>
              </label>
              <button
                className="secondary"
                disabled={!interactive}
                onClick={() => {
                  setPanel(null);
                  choose(snap.kind);
                  game.current?.simulate();
                }}
              >
                <Target />
                Simulate throw
              </button>
            </details>
          </div>
        </Dialog>
      )}
      {debug && !panel && (
        <aside className="debug">
          <button aria-label="Close statistics" onClick={() => setDebug(false)}>
            <X size={14} />
          </button>
          <b>Live statistics</b>
          <pre>
            {[
              `${snap.phase.toUpperCase()} · ${snap.fps.toFixed(0)} fps`,
              `${viewMode} / ${mode}`,
              `Hand   ${hand?.detected ? "yes" : "no"} · pinch ${hand?.pinch ? "yes" : "no"}`,
              `Handedness confidence ${hand?.detected ? Math.round(hand.confidence * 100) + "%" : "—"}`,
              `Hand speed ${(hand?.speed ?? 0).toFixed(2)} view/s`,
              `Ball   ${vec(snap.position)}`,
              `Vel.   ${vec(snap.velocity)}`,
              `Throw  ${snap.style ?? "—"} / ${snap.speed.toFixed(1)} units/s`,
              `Hit    ${snap.collision}`,
              `Chance ${snap.probability == null ? "—" : Math.round(snap.probability * 100) + "%"} · Shake ${snap.shake}`,
            ].join("\n")}
          </pre>
        </aside>
      )}
    </div>
  );
}
