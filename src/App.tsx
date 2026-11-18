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
import type {
  FloorOptions,
  FloorSession,
  FloorStatus,
  HandStatus,
} from "./ar/types";
import "./floor-view.css";

type View = "idle" | "starting" | "ending" | "error" | FloorStatus;
type Driver = "native" | "camera";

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
  const session = useRef<FloorSession | null>(null);
  const generation = useRef(0);
  const [view, setView] = useState<View>("idle");
  const [driver, setDriver] = useState<Driver>("native");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [hand, setHand] = useState<HandStatus>("loading");
  const [waitingHint, setWaitingHint] = useState(false);

  useEffect(() => {
    let mounted = true;
    const xr = navigator.xr;
    const finish = (native: boolean) => {
      if (mounted) {
        setSupported(native);
        setDriver(native ? "native" : "camera");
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

  function end(switchToCamera = false) {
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
        if (switchToCamera) start("camera");
      });
  }

  function start(method: Driver) {
    if (session.current || !host.current || !overlay.current) return;
    if (!window.isSecureContext) {
      setMessage("Open this page over HTTPS to use floor tracking.");
      setView("error");
      return;
    }
    const id = ++generation.current;
    setMessage("");
    setHand("loading");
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
        method === "native"
          ? new NativeFloorAR(options)
          : new CameraFloorAR(options);
      session.current = next;
      void next
        .start()
        .then(() => {
          if (id !== generation.current) return;
          started = true;
          setView((current) => (current === "starting" ? "scanning" : current));
        })
        .catch((cause) => fail(startError(cause)));
    } catch (cause) {
      fail(startError(cause));
    }
  }

  const intro = view === "idle" || view === "error";
  const busy = view === "starting" || view === "ending";
  return (
    <main
      className="floor-app"
      data-floor-state={view}
      data-floor-driver={driver}
      data-hand-state={intro || busy ? undefined : hand}
    >
      <div
        ref={host}
        className="ar-stage"
        onClick={() => {
          if (driver === "camera" && view === "ready") session.current?.place();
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
              alt="Mossprout, a green woodland creature"
            />
            <div className="launch-copy">
              <h1>Place Mossprout</h1>
              <p>
                Place Mossprout on your floor, then bring a hand into view to
                see your fingers move.
              </p>
              {message && (
                <p className="floor-error" role="alert">
                  {message}
                </p>
              )}
              <button
                className="start-ar"
                disabled={supported === null}
                onClick={() => start(driver)}
              >
                <ScanLine size={21} />
                {view === "error" ? "Try again" : "Start AR"}
                <ArrowUpRight size={18} />
              </button>
              {view === "error" && (driver === "native" || supported) && (
                <button
                  className="alternate-ar"
                  onClick={() =>
                    start(driver === "native" ? "camera" : "native")
                  }
                >
                  {driver === "native"
                    ? "Use camera tracking"
                    : "Use native AR"}
                </button>
              )}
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
              <div className="creature-name">
                <Leaf size={16} /> Mossprout
              </div>
              {!busy && (
                <div
                  className="hand-indicator"
                  role="status"
                  aria-live="polite"
                >
                  <Hand size={15} aria-hidden />
                  {hand === "tracked"
                    ? "Hand tracked"
                    : hand === "loading"
                      ? "Loading hands…"
                      : hand === "searching"
                        ? "Show your hand"
                        : "Hands unavailable"}
                </div>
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
              <div role="status" aria-live="polite" className="floor-status">
                {view === "starting"
                  ? "Starting floor tracking…"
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
                          : "Mossprout placed"}
              </div>
              {view === "ready" && (
                <button
                  className="place-button"
                  onClick={() => session.current?.place()}
                >
                  <Crosshair size={19} />
                  Place here
                </button>
              )}
              {driver === "native" &&
                hand === "camera-unavailable" &&
                !busy && (
                  <button className="hand-switch" onClick={() => end(true)}>
                    {view === "placed" || view === "lost"
                      ? "Enable hands & rescan floor"
                      : "Switch camera to track hands"}
                  </button>
                )}
              {(view === "placed" || view === "lost") && (
                <button
                  className="reposition"
                  onClick={() => session.current?.reposition()}
                >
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
