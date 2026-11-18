import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointer,
} from "react";
import {
  BookOpen,
  Camera,
  CircleHelp,
  Crosshair,
  Focus,
  Hand,
  Layers3,
  Leaf,
  MapPin,
  Maximize,
  MousePointer2,
  Radar,
  RotateCcw,
  Scan,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Target,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { GameRuntime, type GameSnapshot } from "./game/runtime";
import type { BallKind, ForceResult } from "./game/encounter";
import { CameraFeed } from "./input/camera";
import type { HandStatus, HandTracker } from "./input/hand";
import { drawLandmarks } from "./components/landmarks";
import { BallSelector } from "./components/BallSelector";
import { Dialog } from "./components/Dialog";

type Mode = "touch" | "hand";
type Panel = "guide" | "settings" | null;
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
  const [mode, setMode] = useState<Mode>("touch");
  const [panel, setPanel] = useState<Panel>(null);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [rendererError, setRendererError] = useState(false);
  const [supportedXR, setSupportedXR] = useState(false);
  const [sound, setSound] = useState(true);
  const [preview, setPreview] = useState(false);
  const [debug, setDebug] = useState(false);
  const [landmarks, setLandmarks] = useState(false);
  const [trackingLoad, setTrackingLoad] = useState(false);
  const [scale, setScale] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [sensitivity, setSensitivity] = useState(1);
  const [force, setForce] = useState<ForceResult>("auto");
  const [expanded, setExpanded] = useState(false);
  const [session, setSession] = useState(1);
  const [guideTab, setGuideTab] = useState<"controls" | "balls">("controls");
  const root = useRef<HTMLDivElement>(null);
  const sceneHost = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const game = useRef<GameRuntime | null>(null);
  const camera = useRef<CameraFeed | null>(null);
  const tracker = useRef<HandTracker | null>(null);
  const tracking = useRef<HandStatus | null>(null);
  const skeleton = useRef<HTMLCanvasElement>(null);
  const flags = useRef({ landmarks, panel, sensitivity });
  flags.current = { landmarks, panel, sensitivity };
  const liveRef = useRef(false);
  const operation = useRef(0);
  const gesture = useRef<null | {
    id: number;
    x: number;
    y: number;
    dragged: boolean;
  }>(null);

  function cameraOff() {
    operation.current++;
    camera.current?.stop();
    liveRef.current = false;
    setLive(false);
    setBusy(false);
    setMode("touch");
    game.current?.cancel();
  }
  async function cameraOn(next: Mode = "touch") {
    const op = ++operation.current;
    setBusy(true);
    setNotice("");
    try {
      if (!liveRef.current) await camera.current!.start();
      if (op !== operation.current) return;
      liveRef.current = true;
      setLive(true);
      setMode(next);
    } catch (err) {
      if (op !== operation.current) return;
      setNotice(
        err instanceof Error
          ? err.message
          : "Camera unavailable. You can play in the grove.",
      );
      setMode("touch");
    } finally {
      if (op === operation.current) setBusy(false);
    }
  }
  useEffect(() => {
    const feed = new CameraFeed(video.current!, (message) => {
      cameraOff();
      setNotice(message);
    });
    camera.current = feed;
    try {
      game.current = new GameRuntime(sceneHost.current!, setSnap);
    } catch {
      setRendererError(true);
    }
    navigator.xr
      ?.isSessionSupported("immersive-ar")
      .then(setSupportedXR)
      .catch(() => {});
    // Mobile players enter through camera permission. Desktop starts in the practice habitat.
    if (matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0)
      void cameraOn("hand");
    function leave() {
      cameraOff();
    }
    window.addEventListener("pagehide", leave);
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setExpanded(false);
    }
    window.addEventListener("keydown", key);
    return () => {
      operation.current++;
      feed.stop();
      game.current?.dispose();
      game.current = null;
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("keydown", key);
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
  }, [sound, preview, scale, offsetX, offsetY, force, sensitivity]);
  useEffect(() => {
    if (mode !== "hand" || !live) return;
    let disposed = false;
    let instance: HandTracker | undefined;
    const fallback = (message: string) => {
      if (!disposed) {
        setMode("touch");
        setNotice(message + " Touch controls are ready.");
      }
    };
    setTrackingLoad(true);
    void (async () => {
      const { HandTracker } = await import("./input/hand");
      if (disposed) return;
      instance = new HandTracker(
        video.current!,
        {
          grab: (...args) => {
            if (!flags.current.panel) game.current?.grab(...args);
          },
          move: (...args) => {
            if (!flags.current.panel) game.current?.move(...args);
          },
          release: (...args) => {
            if (!flags.current.panel) game.current?.release(...args);
          },
          cancel: () => game.current?.cancel(),
          update: (status) => {
            tracking.current = status;
            if (flags.current.landmarks && skeleton.current)
              drawLandmarks(skeleton.current, status.points, status.pinch);
          },
          error: fallback,
        },
        sceneHost.current!,
      );
      tracker.current = instance;
      instance.sensitivity = flags.current.sensitivity;
      await instance.start();
    })()
      .catch((error) =>
        fallback(
          error instanceof Error
            ? error.message
            : "Hand tracking could not start.",
        ),
      )
      .finally(() => {
        if (!disposed) setTrackingLoad(false);
      });
    return () => {
      disposed = true;
      instance?.stop();
      tracker.current = null;
      tracking.current = null;
      game.current?.cancel();
      setTrackingLoad(false);
    };
  }, [mode, live]);
  useEffect(() => {
    if (tracker.current) tracker.current.sensitivity = sensitivity;
  }, [sensitivity]);
  useEffect(() => {
    if (panel) game.current?.cancel();
  }, [panel]);

  const interactive = snap.phase === "ready" || snap.phase === "held";
  const viewMode = snap.xr
    ? "Spatial AR"
    : live
      ? "Camera AR"
      : "Practice mode";
  function reset() {
    game.current?.reset();
    setSession((n) => n + 1);
    setNotice("");
  }
  function selectMode(next: Mode) {
    if (snap.xr && next === "hand") return;
    game.current?.cancel();
    if (next === "hand" && !live) {
      void cameraOn("hand");
      return;
    }
    setMode(next);
    setNotice("");
  }
  function normalized(e: ReactPointer<HTMLElement>) {
    const box = sceneHost.current!.getBoundingClientRect();
    return [
      (e.clientX - box.left) / box.width,
      Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)),
    ] as const;
  }
  function ballDown(e: ReactPointer<HTMLButtonElement>, kind: BallKind) {
    if (!interactive || e.button !== 0) return;
    game.current?.select(kind);
    if (mode !== "touch") return;
    gesture.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dragged: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function ballMove(e: ReactPointer<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    const [x, y] = normalized(e);
    if (!g.dragged && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 5) {
      g.dragged = true;
      game.current?.grab(x, y);
    }
    if (g.dragged) game.current?.move(x, y);
  }
  function ballUp(e: ReactPointer<HTMLDivElement>) {
    if (gesture.current?.id !== e.pointerId) return;
    if (gesture.current?.dragged) game.current?.release(...normalized(e));
    gesture.current = null;
  }
  async function enterXR() {
    const wasLive = liveRef.current;
    cameraOff();
    setPanel(null);
    setNotice("");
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
    } catch (err) {
      await restore();
      setNotice(
        err instanceof Error ? err.message : "Spatial AR could not start.",
      );
    }
  }
  const hand = tracking.current;
  const handHint = trackingLoad
    ? "Starting hand tracking…"
    : hand?.detected
      ? "Pinch to grab a ball"
      : "Show your hand to the camera";
  const hint =
    snap.phase === "ready"
      ? mode === "hand"
        ? handHint
        : "Swipe up to throw"
      : snap.phase === "held" && mode === "hand"
        ? "Flick and release your pinch"
        : snap.phase === "shaking"
          ? `Shake ${snap.shake} of 3`
          : phaseText[snap.phase];
  return (
    <div
      ref={root}
      className={
        "app" +
        (expanded || snap.xr ? " expanded" : "") +
        (snap.xr ? " xr" : "") +
        (live ? " camera-live" : "")
      }
    >
      <header className="topbar">
        <div className="bar-inner">
          <div className="brand">
            <img alt="" src="/mark.svg" />
            <span>Wildfield</span>
            <small>AR</small>
          </div>
          <nav aria-label="Game navigation">
            <button
              className={"nav-button " + (!panel ? "active" : "")}
              onClick={() => setPanel(null)}
            >
              <Crosshair />
              Encounter
            </button>
            <button className="nav-button" onClick={() => setPanel("guide")}>
              <BookOpen />
              Field guide
            </button>
          </nav>
          <div className="top-actions">
            <span className="connection">
              <i className="status-dot" />
              Session active
            </span>
            <span className="separator" />
            <button
              className="icon-button"
              title={sound ? "Mute sound" : "Enable sound"}
              aria-label={sound ? "Mute sound" : "Enable sound"}
              aria-pressed={sound}
              onClick={() => setSound(!sound)}
            >
              {sound ? <Volume2 /> : <VolumeX />}
            </button>
            <button
              className="icon-button"
              title="Settings"
              aria-label="Settings"
              onClick={() => setPanel("settings")}
            >
              <Settings2 />
            </button>
          </div>
        </div>
      </header>
      <main>
        <section className="viewport" aria-label="Wild encounter play area">
          <div className="habitat" />
          <video
            muted
            playsInline
            autoPlay
            ref={video}
            className={"camera-feed" + (live ? " visible" : "")}
          />
          <div className="vignette" />
          <div
            ref={sceneHost}
            className="scene"
            style={{ pointerEvents: mode === "hand" ? "none" : undefined }}
          />
          {landmarks && mode === "hand" && (
            <canvas
              ref={skeleton}
              className="hand-overlay"
              aria-hidden="true"
            />
          )}
          {rendererError && (
            <div className="render-failure">
              <img alt="Mossprout" src="/mossprout.png" />
              <span>Enable WebGL in your browser to play.</span>
            </div>
          )}
          <div className="specimen">
            <div className="eyebrow">
              <i className="status-dot" />
              Wild encounter
            </div>
            <h1>Mossprout</h1>
            <div className="species">
              <span className="type">
                <Leaf />
                Grass
              </span>
              <i />
              <span>Lv. 01</span>
            </div>
          </div>
          <div className="view-tag">
            <span className="view-icon">
              <Focus />
            </span>
            {viewMode}
          </div>
          <div className="in-view-actions">
            <button
              className="expand-button"
              aria-label="Encounter settings"
              onClick={() => setPanel("settings")}
            >
              <Settings2 />
            </button>
            <button
              className="expand-button"
              aria-label="Restart encounter"
              onClick={reset}
            >
              <RotateCcw />
            </button>
          </div>
          <span className="corner top-left" />
          <span className="corner top-right" />
          <span className="corner bottom-left" />
          <span className="corner bottom-right" />
          <div className="scene-bottom">
            <div className="habitat-label">
              <MapPin />
              <span>
                {snap.xr
                  ? "Tracked surface"
                  : live
                    ? "Local surroundings"
                    : "Mosswood Grove"}
              </span>
            </div>
            <button
              className="expand-button"
              aria-label={
                expanded ? "Exit expanded view" : "Expand encounter view"
              }
              title={expanded ? "Exit expanded view" : "Expand encounter view"}
              onClick={() =>
                snap.xr ? void game.current?.endXR() : setExpanded(!expanded)
              }
            >
              {expanded || snap.xr ? <X /> : <Maximize />}
            </button>
          </div>
          {snap.phase === "success" ? (
            <div className="success-card">
              <Sparkles />
              <strong>Creature Captured!</strong>
              <button onClick={reset}>
                New encounter <RotateCcw size={14} />
              </button>
            </div>
          ) : (
            <div
              className={"throw-hint " + (snap.phase === "ready" ? "idle" : "")}
              aria-live="polite"
            >
              {mode === "hand" ? <Hand /> : <MousePointer2 />}
              {hint}
              {snap.phase === "thrown" && snap.style && <b>{snap.style}</b>}
            </div>
          )}
          {busy && (
            <div className="notice">
              Waiting for camera access…
              <button aria-label="Cancel camera request" onClick={cameraOff}>
                <X />
              </button>
            </div>
          )}
          {!!notice && !busy && (
            <div className="notice" role="status">
              {notice}
              <button
                aria-label="Dismiss message"
                onClick={() => setNotice("")}
              >
                <X />
              </button>
            </div>
          )}
        </section>
        <div
          className="console"
          onPointerMove={ballMove}
          onPointerUp={ballUp}
          onPointerCancel={() => {
            gesture.current = null;
            game.current?.cancel();
          }}
        >
          <BallSelector
            selected={snap.kind}
            disabled={!interactive || rendererError}
            select={(k) => game.current?.select(k)}
            onBallPointer={ballDown}
          />
          <section className="controls">
            <h2>
              <SlidersHorizontal />
              Controls
            </h2>
            <div className="mode-picker">
              <button
                disabled={busy}
                aria-pressed={mode === "touch"}
                onClick={() => selectMode("touch")}
              >
                <MousePointer2 />
                Touch
              </button>
              <button
                disabled={busy || snap.xr}
                aria-pressed={mode === "hand"}
                onClick={() => selectMode("hand")}
              >
                <Hand />
                Hand tracking
              </button>
            </div>
            <button
              className="camera-button"
              disabled={busy}
              onClick={() =>
                snap.xr
                  ? void game.current?.endXR()
                  : live
                    ? cameraOff()
                    : void cameraOn()
              }
            >
              <Camera />
              {snap.xr
                ? "Exit spatial AR"
                : live
                  ? "Turn camera off"
                  : "Enable camera"}
              <span>↗</span>
            </button>
          </section>
        </div>
        <footer>
          <span className="encounter-id">
            <Radar />
            Encounter {String(session).padStart(3, "0")}
          </span>
          <span className="footer-line" />
          <button onClick={reset}>
            <RotateCcw />
            Reset encounter
          </button>
          <button
            className="mobile-guide"
            aria-label="Field guide"
            onClick={() => setPanel("guide")}
          >
            <CircleHelp />
          </button>
        </footer>
      </main>
      {panel === "guide" && (
        <Dialog title="Field guide" onClose={() => setPanel(null)}>
          <div className="guide-tabs">
            <button
              aria-pressed={guideTab === "controls"}
              onClick={() => setGuideTab("controls")}
            >
              Throwing
            </button>
            <button
              aria-pressed={guideTab === "balls"}
              onClick={() => setGuideTab("balls")}
            >
              Capture balls
            </button>
          </div>
          {guideTab === "controls" ? (
            <div className="guide-copy">
              <h3>
                <MousePointer2 />
                Touch throwing
              </h3>
              <p>
                Select a ball, then drag upward from the ball or the clearing.
                Release while moving toward Mossprout. A sideways arc adds spin.
              </p>
              <h3>
                <Hand />
                Hand tracking
              </h3>
              <p>
                Enable Hand tracking and allow the rear camera. Keep your wrist
                and fingertips in view. Pinch your thumb and index finger, move
                the ball, then open your pinch while flicking upward.
              </p>
              <h3>
                <Focus />
                Ground placement
              </h3>
              <p>
                Point the camera toward the floor. Use Settings to align the
                creature in camera mode. On supported devices, Spatial AR lets
                you tap a detected surface.
              </p>
              <button
                className="primary"
                onClick={() => {
                  setPanel(null);
                  game.current?.simulate();
                }}
              >
                Try a practice throw <Target size={15} />
              </button>
            </div>
          ) : (
            <div className="guide-copy">
              <h3>
                <Layers3 />
                Catch rates
              </h3>
              <p>
                Standard, Advanced, and Premium Balls start at 45%, 65%, and
                85%. Aim for the center for a 10-point bonus. Curve throws add
                10 points and fast throws add 5, up to a 95% chance.
              </p>
              <p>
                After impact, watch the ball land and shake. Three complete
                shakes secure the catch.
              </p>
            </div>
          )}
        </Dialog>
      )}
      {panel === "settings" && (
        <Dialog title="Encounter settings" onClose={() => setPanel(null)}>
          <div className="settings-body">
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
                Camera mode uses an approximate floor. Adjust Mossprout to match
                your view.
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
                  Start spatial AR
                </button>
              )}
            </details>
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
