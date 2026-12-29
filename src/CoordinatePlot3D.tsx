import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { CylindricalPoint } from './coordinateUtils'

type CoordinatePlot3DProps = {
  points: CylindricalPoint[];
};

class ViewerStatusStore {
  private error: string | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.error;

  getServerSnapshot = () => null;

  setError(error: string) {
    this.error = error;
    this.listeners.forEach((listener) => listener());
  }
}

export default function CoordinatePlot3D({ points }: CoordinatePlot3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointsGroupRef = useRef<THREE.Group | null>(null);
  const renderRef = useRef<(() => void) | null>(null);
  const statusStore = useMemo(() => new ViewerStatusStore(), []);
  const viewerError = useSyncExternalStore(
    statusStore.subscribe,
    statusStore.getSnapshot,
    statusStore.getServerSnapshot
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const host = container;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (error) {
      console.error('Could not initialize the 3D coordinate viewer.', error);
      statusStore.setError('The 3D viewer could not start because WebGL is unavailable.');
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f8f9fb');
    scene.add(new THREE.GridHelper(2, 10, '#b8c2cf', '#dce1e8'));
    scene.add(new THREE.AxesHelper(1.15));

    const pointsGroup = new THREE.Group();
    pointsGroupRef.current = pointsGroup;
    scene.add(pointsGroup);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(3, 2.5, 3);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.target.set(0, 0, 0);

    let animationFrame: number | null = null;
    function render() {
      if (animationFrame !== null) {
        return;
      }
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = null;
        renderer.render(scene, camera);
      });
    }

    renderRef.current = render;
    controls.addEventListener('change', render);

    function resizeViewer() {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width === 0 || height === 0) {
        return;
      }

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      render();
    }

    const resizeObserver = new ResizeObserver(resizeViewer);
    resizeObserver.observe(host);
    controls.update();
    resizeViewer();

    return () => {
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
      }
      resizeObserver.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      renderer.dispose();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.Points ||
          object instanceof THREE.LineSegments
        ) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) {
            object.material.forEach((material) => material.dispose());
          } else {
            object.material.dispose();
          }
        }
      });
      host.removeChild(renderer.domElement);
      pointsGroupRef.current = null;
      renderRef.current = null;
    };
  }, [statusStore]);

  useEffect(() => {
    const pointsGroup = pointsGroupRef.current;
    if (!pointsGroup) {
      return;
    }

    for (const child of [...pointsGroup.children]) {
      if (child instanceof THREE.Mesh || child instanceof THREE.Points) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((material) => material.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
    pointsGroup.clear();
    if (points.length === 0) {
      renderRef.current?.();
      return;
    }

    const cartesianPoints = points.map(({ radius, thetaDegrees, z }) => {
      const thetaRadians = (thetaDegrees * Math.PI) / 180;
      return {
        x: radius * Math.cos(thetaRadians),
        y: z,
        z: radius * Math.sin(thetaRadians),
      };
    });
    let extent = 1;
    for (const point of cartesianPoints) {
      extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
    }

    const positions = new Float32Array(cartesianPoints.length * 3);
    cartesianPoints.forEach((point, index) => {
      const offset = index * 3;
      positions[offset] = point.x / extent;
      positions[offset + 1] = point.y / extent;
      positions[offset + 2] = point.z / extent;
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: '#2563eb',
      size: 5,
      sizeAttenuation: false,
    });
    pointsGroup.add(new THREE.Points(geometry, material));
    renderRef.current?.();
  }, [points]);

  return (
    <div className="CoordinatePlot" ref={containerRef}>
      {viewerError ? (
        <p className="CoordinatePlotError" role="alert">{viewerError}</p>
      ) : points.length === 0 ? (
        <p className="CoordinatePlotEmpty">Add coordinates to see them here.</p>
      ) : null}
    </div>
  );
}
