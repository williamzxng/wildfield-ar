import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Crosshair,
  Hand,
  Leaf,
  Move,
  RotateCcw,
  ScanLine,
  X,
} from "lucide-react";
import { NativeFloorAR } from "./ar/NativeFloorAR";
import { CameraFloorAR } from "./ar/CameraFloorAR";
import { HandCamera } from "./ar/HandCamera";
import { HandTrackingDetails } from "./components/HandTrackingDetails";
import type {
  FloorOptions,
  FloorSession,
  FloorStatus,
  HandStatus,
} from "./ar/types";
import type { BallKind, Phase } from "./game/encounter";
import "./floor-view.css";

type View = "idle" | "starting" | "ending" | "error" | "hands" | FloorStatus;
type Driver = "native" | "camera" | "hands";

const handLabels: Record<HandStatus, string> = {
  loading: "Loading hand tracker…",
  searching: "Looking for a hand",
  tracked: "Hand tracked",
  "no-frames": "Camera frames paused",
  "camera-unavailable": "AR camera image unavailable",
  "render-unavailable": "3D hand unavailable",
  unavailable: "Hand tracker unavailable",
};

const ballNames: Record<BallKind, string> = {
  standard: "Standard",
  advanced: "Advanced",
  premium: "Premium",
};

function catchMessage(phase: Phase, kind: BallKind, shake: number) {
  switch (phase) {
    case "held":
      return (
        ballNames[kind] + " ball. Flick toward Mossprout and open your fingers."
      );
    case "thrown":
      return "Ball in flight";
    case "missed":
      return "Missed! Pick up another ball.";
    case "impact":
      return "A hit!";
    case "absorbing":
      return "Mossprout is inside!";
    case "landing":
      return "Watch the ball…";
    case "shaking":
      return "Shake " + shake + " of 3…";
    case "success":
      return "Mossprout caught!";
    case "escaped":
      return "Mossprout broke free!";
    default:
      return "Pinch one of the three balls on the ground.";
  }
}

function startError(cause: unknown) {
  if (cause instanceof DOMException) {
    if (cause.name === "NotAllowedError" || cause.name === "SecurityError")
      return "Chrome needs permission to use your camera and AR sensors. Allow access in this site's settings, then try again.";
    if (cause.name === "NotReadableError")
      return "Your camera is busy. Close any other camera app and try again.";
    if (cause.name === "NotSupportedError")
      return "Native floor tracking is unavailable on this device. Try camera tracking instead.";
  }
  return cause instanceof Error
    ? cause.message
    : "Floor tracking could not start. Try again in your phone's browser.";
}

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const session = useRef<FloorSession | HandCamera | null>(null);
  const generation = useRef(0);
  const [view, setView] = useState<View>("idle");
  const [driver, setDriver] = useState<Driver>("hands");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [hand, setHand] = useState<HandStatus>("loading");
  const [encounter, setEncounter] = useState<{
    phase: Phase;
    kind: BallKind;
    shake: number;
  }>({
    phase: "ready",
    kind: "standard",
    shake: 0,
  });
  const [waitingHint, setWaitingHint] = useState(false);
  const [waitingForHand, setWaitingForHand] = useState(false);

  useEffect(() => {
    let mounted = true;
    const xr = navigator.xr;
    const finish = (native: boolean) => {
      if (mounted) {
        setSupported(native);
      }
    };
    // Support detection happens before the button is enabled. requestSession
    // must still be called synchronously inside the subsequent click handler.
    let settled = false;
    const resolved = (value: boolean) => {
      if (!settled) {
        settled = true;
        finish(value);
      }
    };
    const timeout = window.setTimeout(() => resolved(!!xr), 3000);
    if (xr)
      xr.isSessionSupported("immersive-ar").then(resolved, () =>
        resolved(false),
      );
    else resolved(false);
    const leave = () => {
      ++generation.current;
      const current = session.current;
      session.current = null;
      current?.dispose();
      if (mounted) setView("idle");
    };
    window.addEventListener("pagehide", leave);
    return () => {
      mounted = false;
      clearTimeout(timeout);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
  useEffect(() => {
    setWaitingHint(false);
    if (view !== "scanning") return;
    const timer = setTimeout(() => setWaitingHint(true), 10000);
    return () => clearTimeout(timer);
  }, [view]);
  useEffect(() => {
    setWaitingForHand(false);
    if (hand !== "searching" || view !== "placed") return;
    const timer = setTimeout(() => setWaitingForHand(true), 10000);
    return () => clearTimeout(timer);
  }, [hand, view]);

  function end(next?: Driver) {
    const current = session.current;
    if (!current) return;
    const id = ++generation.current;
    session.current = null;
    setView("ending");
    void current
      .stop()
      .catch(() => {})
      .finally(() => {
        current.dispose();
        if (generation.current !== id) return;
        setView("idle");
        setMessage("");
        if (next) start(next);
      });
  }

  function start(method: Driver) {
    if (session.current || !host.current || !overlay.current) return;
    if (!window.isSecureContext) {
      setMessage("Open this page over HTTPS to use your camera.");
      setView("error");
      return;
    }
    const id = ++generation.current;
    setMessage("");
    setHand("loading");
    setEncounter({ phase: "ready", kind: "standard", shake: 0 });
    setDriver(method);
    setView("starting");
    const fail = (reason: string) => {
      if (id !== generation.current) return;
      ++generation.current;
      const current = session.current;
      session.current = null;
      current?.dispose();
      setMessage(reason);
      setView("error");
    };
    let started = false;
    const options: FloorOptions = {
      host: host.current,
      overlay: overlay.current,
      onStatus: (status) => {
        if (id === generation.current) setView(status);
      },
      onHandStatus: (status) => {
        if (id === generation.current) setHand(status);
      },
      onEncounter: (phase, kind, shake) => {
        if (id === generation.current) setEncounter({ phase, kind, shake });
      },
      onEnd: () => {
        if (id !== generation.current || !started) return;
        ++generation.current;
        const current = session.current;
        session.current = null;
        current?.dispose();
        setView("idle");
      },
      onError: fail,
    };
    try {
      const next =
        method === "hands"
          ? new HandCamera(options)
          : method === "native"
            ? new NativeFloorAR(options)
            : new CameraFloorAR(options);
      session.current = next;
      void next
        .start()
        .then(() => {
          if (id !== generation.current) return;
          started = true;
          setView((current) =>
            current === "starting"
              ? method === "hands"
                ? "hands"
                : "scanning"
              : current,
          );
        })
        .catch((cause) => fail(startError(cause)));
    } catch (cause) {
      fail(startError(cause));
    }
  }

  const intro = view === "idle" || view === "error";
  const busy = view === "starting" || view === "ending";
  const handOnly = driver === "hands";
  const showHand = handOnly || view === "placed";
  const handTrouble =
    hand === "no-frames" ||
    hand === "camera-unavailable" ||
    hand === "unavailable" ||
    hand === "render-unavailable";
  function place() {
    const current = session.current;
    if (current && "place" in current) current.place();
  }
  function reposition() {
    const current = session.current;
    if (current && "reposition" in current) current.reposition();
  }
  return (
    <main
      className="floor-app"
      data-floor-state={view}
      data-floor-driver={driver}
      data-hand-state={intro || busy ? undefined : hand}
      data-encounter={view === "placed" ? encounter.phase : undefined}
      data-ball-kind={view === "placed" ? encounter.kind : undefined}
    >
      <div
        ref={host}
        className="ar-stage"
        onClick={() => {
          if (driver === "camera" && view === "ready") place();
        }}
      />
      <div ref={overlay} className={"floor-overlay" + (intro ? " intro" : "")}>
        {intro ? (
          <div className="welcome">
            <div className="wordmark">
              <img src="/mark.svg" alt="" />
              Wildfield
            </div>
            <img
              className="welcome-sprite"
              src="/mossprout.png"
              alt="Mossprout"
            />
            <div className="launch-copy">
              <h1>Wildfield AR</h1>
              <p>
                Place Mossprout on your floor. Pick up a ball, then flick and
                release to catch it.
              </p>
              {message && (
                <p className="floor-error" role="alert">
                  {message}
                </p>
              )}
              <button
                className="start-ar"
                disabled={supported === null}
                onClick={() =>
                  start(
                    view === "error" && driver === "native"
                      ? "camera"
                      : supported
                        ? "native"
                        : "camera",
                  )
                }
              >
                <ScanLine size={21} />
                Place Mossprout
                <ArrowUpRight size={18} />
              </button>
              <button className="floor-launch" onClick={() => start("hands")}>
                <Hand size={17} />
                Track my hand
              </button>
              <div>
                <a
                  href="/THIRD-PARTY-NOTICES.txt"
                  target="_blank"
                  rel="noreferrer"
                >
                  Software credits
                </a>
              </div>
            </div>
          </div>
        ) : (
          <>
            <header className="floor-top">
              {!handOnly && (
                <div className="creature-name">
                  <Leaf size={16} /> Mossprout
                </div>
              )}
              {showHand && view !== "ending" && (
                <HandTrackingDetails
                  root={overlay}
                  label={handLabels[hand]}
                  mode={
                    handOnly
                      ? "Rear camera"
                      : driver === "native"
                        ? "WebXR"
                        : "Camera AR"
                  }
                />
              )}
              <button
                className="end-ar"
                onClick={() => end()}
                aria-label="End AR"
                disabled={view === "ending"}
              >
                <X size={18} />
              </button>
            </header>
            <div className="floor-actions">
              {view !== "hands" && (
                <div role="status" aria-live="polite" className="floor-status">
                  {view === "starting"
                    ? handOnly
                      ? "Opening rear camera…"
                      : "Starting floor tracking…"
                    : view === "ending"
                      ? "Closing camera…"
                      : view === "scanning"
                        ? waitingHint
                          ? "Try a brighter floor with visible texture. Move slowly sideways."
                          : "Point at the floor and move your phone slowly side to side."
                        : view === "lost"
                          ? "Tracking paused. Point back at the same patch of floor."
                          : view === "ready"
                            ? "Floor found"
                            : catchMessage(
                                encounter.phase,
                                encounter.kind,
                                encounter.shake,
                              )}
                </div>
              )}
              {view === "hands" && hand === "searching" && (
                <div className="floor-status">
                  Show your whole hand to the rear camera, from wrist to
                  fingertips.
                </div>
              )}
              {showHand && handTrouble && !busy && (
                <div className="floor-status hand-help">
                  {hand === "no-frames"
                    ? "The tracker stopped receiving camera frames."
                    : hand === "camera-unavailable"
                      ? "Your AR session can place Mossprout, but the hand tracker needs a camera image."
                      : hand === "render-unavailable"
                        ? "The phone could not draw the 3D hand."
                        : "The hand model could not start on this phone."}
                </div>
              )}
              {view === "ready" && (
                <button className="place-button" onClick={place}>
                  <Crosshair size={19} />
                  Place here
                </button>
              )}
              {showHand && handTrouble && !busy && (
                <button
                  className="hand-switch"
                  onClick={() => end(driver === "native" ? "camera" : "hands")}
                >
                  {driver === "native"
                    ? "Rescan floor with hand tracking"
                    : handOnly
                      ? "Restart hand camera"
                      : "Open hand camera"}
                </button>
              )}
              {waitingForHand && hand === "searching" && !busy && !intro && (
                <button className="reposition" onClick={() => end("hands")}>
                  Try hand camera only
                </button>
              )}
              {view === "placed" && encounter.phase === "success" && (
                <button
                  className="place-button"
                  onClick={() => {
                    const current = session.current;
                    if (current && "restartEncounter" in current)
                      current.restartEncounter?.();
                  }}
                >
                  Catch another
                </button>
              )}
              {(view === "placed" || view === "lost") && (
                <button className="reposition" onClick={reposition}>
                  <RotateCcw size={14} />
                  Reposition
                </button>
              )}
              {view === "scanning" && (
                <Move className="scan-motion" size={22} aria-hidden />
              )}
              {busy && <span className="loading-dot" aria-hidden />}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
