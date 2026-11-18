import * as THREE from "three";

export class SurfacePlacement {
  private session: XRSession | null = null;
  private hitSource: XRHitTestSource | null = null;
  private anchor: XRAnchor | null = null;
  private pendingPlacement = false;
  private yaw = 0;
  private generation = 0;
  private marker: THREE.Mesh;
  placed = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private stage: THREE.Group,
    scene: THREE.Scene,
  ) {
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.12, 0.132, 72).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xbfffd5,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.marker.matrixAutoUpdate = false;
    this.marker.visible = false;
    scene.add(this.marker);
  }

  get active() {
    return !!this.session;
  }
  async start(
    overlay: HTMLElement,
    onPlacement: () => void,
    onNativeThrow: () => void,
    onEnd: () => void,
  ) {
    if (this.session) return;
    if (!navigator.xr)
      throw new Error("Immersive AR is unavailable in this browser.");
    const session = await navigator.xr.requestSession("immersive-ar", {
      requiredFeatures: ["hit-test"],
      optionalFeatures: ["dom-overlay", "anchors"],
      domOverlay: { root: overlay },
    });
    this.session = session;
    const generation = ++this.generation;
    const select = () => {
      if (!this.placed) this.requestPlacement();
      else onNativeThrow();
    };
    const beforeSelect = (e: Event) => e.preventDefault();
    const finish = () => {
      session.removeEventListener("select", select);
      overlay.removeEventListener("beforexrselect", beforeSelect);
      this.hitSource?.cancel();
      this.hitSource = null;
      this.anchor?.delete();
      this.anchor = null;
      this.generation++;
      this.marker.visible = false;
      this.stage.visible = true;
      this.pendingPlacement = false;
      this.placed = false;
      this.session = null;
      onEnd();
    };
    session.addEventListener("end", finish, { once: true });
    session.addEventListener("select", select);
    overlay.addEventListener("beforexrselect", beforeSelect);
    try {
      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType("local");
      await this.renderer.xr.setSession(session);
      const viewer = await session.requestReferenceSpace("viewer");
      const source = await session.requestHitTestSource?.({ space: viewer });
      if (!source)
        throw new Error("This device could not start surface detection.");
      if (generation !== this.generation) {
        source.cancel();
        return;
      }
      this.hitSource = source;
      this.stage.visible = false;
      this.didPlace = onPlacement;
    } catch (error) {
      if (this.session === session) await session.end().catch(() => {});
      throw error;
    }
  }

  private didPlace: () => void = () => {};
  requestPlacement() {
    if (this.marker.visible && !this.placed) this.pendingPlacement = true;
  }

  update(frame: XRFrame) {
    const reference = this.renderer.xr.getReferenceSpace();
    if (!reference || !this.hitSource) return;
    if (this.placed) {
      if (this.anchor && frame.trackedAnchors?.has(this.anchor)) {
        const pose = frame.getPose(this.anchor.anchorSpace, reference);
        if (pose)
          this.stage.position.setFromMatrixPosition(
            new THREE.Matrix4().fromArray(pose.transform.matrix),
          );
      }
      return;
    }
    const results = frame.getHitTestResults(this.hitSource);
    const matrix = new THREE.Matrix4();
    const result = results.find((hit) => {
      const pose = hit.getPose(reference);
      if (!pose) return false;
      matrix.fromArray(pose.transform.matrix);
      return matrix.elements[5] > 0.9;
    });
    this.marker.visible = !!result;
    if (!result) {
      this.pendingPlacement = false;
      return;
    }
    this.marker.matrix.copy(matrix);
    this.marker.matrixWorldNeedsUpdate = true;
    if (!this.pendingPlacement) return;
    this.pendingPlacement = false;
    this.placed = true;
    this.marker.visible = false;
    this.stage.position.setFromMatrixPosition(matrix);
    const camera = this.renderer.xr
      .getCamera()
      .getWorldPosition(new THREE.Vector3());
    this.yaw = Math.atan2(
      camera.x - this.stage.position.x,
      camera.z - this.stage.position.z,
    );
    this.stage.rotation.set(0, this.yaw, 0);
    this.stage.scale.setScalar(0.34);
    this.stage.visible = true;
    const generation = this.generation;
    result
      .createAnchor?.()
      .then((anchor) => {
        if (generation === this.generation) this.anchor = anchor;
        else anchor.delete();
      })
      .catch(() => {
        /* The reference-space pose also supports fixed placement. */
      });
    this.didPlace();
  }
  async end() {
    if (this.session) await this.session.end();
  }
}
