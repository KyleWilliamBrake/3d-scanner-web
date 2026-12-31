import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import type { CylindricalPoint } from './coordinateUtils'
import { createPrintableStl } from './stlExport'

type CoordinatePlot3DProps = {
  points: CylindricalPoint[];
  scale: string;
  isScaleCalibrated: boolean;
  measurementUnit: MeasurementUnit;
  showStlPreview?: boolean;
  isScanActive?: boolean;
  onCalibrationChange: (scale: string, unit: MeasurementUnit) => void;
  onToggleStlPreview?: () => void;
};

type MeasureSelection = {
  sourcePoints: CylindricalPoint[];
  points: THREE.Vector3[];
};

type StandardView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
type ViewRotation = 'up' | 'down' | 'left' | 'right';
type MeasurementUnit = 'mm' | 'cm' | 'in';

type CubeFaceFrame = {
  normal: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
};

type CubeFaceRegion = {
  id: string;
  horizontal: -1 | 0 | 1;
  vertical: -1 | 0 | 1;
  description: string;
};

const STANDARD_VIEWS: Record<StandardView, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, 1, 0),
  bottom: new THREE.Vector3(0, -1, 0),
};

const CUBE_FACE_FRAMES: Record<StandardView, CubeFaceFrame> = {
  front: {
    normal: new THREE.Vector3(0, 0, 1),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
  },
  back: {
    normal: new THREE.Vector3(0, 0, -1),
    right: new THREE.Vector3(-1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
  },
  left: {
    normal: new THREE.Vector3(-1, 0, 0),
    right: new THREE.Vector3(0, 0, 1),
    up: new THREE.Vector3(0, 1, 0),
  },
  right: {
    normal: new THREE.Vector3(1, 0, 0),
    right: new THREE.Vector3(0, 0, -1),
    up: new THREE.Vector3(0, 1, 0),
  },
  top: {
    normal: new THREE.Vector3(0, 1, 0),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0, 1),
  },
  bottom: {
    normal: new THREE.Vector3(0, -1, 0),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 0, -1),
  },
};

const CUBE_FACE_REGIONS: CubeFaceRegion[] = [
  { id: 'top-left', horizontal: -1, vertical: 1, description: 'upper-left corner' },
  { id: 'top', horizontal: 0, vertical: 1, description: 'top edge' },
  { id: 'top-right', horizontal: 1, vertical: 1, description: 'upper-right corner' },
  { id: 'left', horizontal: -1, vertical: 0, description: 'left edge' },
  { id: 'center', horizontal: 0, vertical: 0, description: 'face' },
  { id: 'right', horizontal: 1, vertical: 0, description: 'right edge' },
  { id: 'bottom-left', horizontal: -1, vertical: -1, description: 'lower-left corner' },
  { id: 'bottom', horizontal: 0, vertical: -1, description: 'bottom edge' },
  { id: 'bottom-right', horizontal: 1, vertical: -1, description: 'lower-right corner' },
];

const MEASUREMENT_UNIT_IN_MM: Record<MeasurementUnit, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
};

function isMeasurementUnit(value: string): value is MeasurementUnit {
  return value === 'mm' || value === 'cm' || value === 'in';
}

function clearRenderableGroup(group: THREE.Group) {
  for (const child of [...group.children]) {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Points ||
      child instanceof THREE.Line
    ) {
      child.geometry.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((material) => material.dispose());
      } else {
        child.material.dispose();
      }
    }
    group.remove(child);
  }
}

function getPointCloudExtent(points: CylindricalPoint[]) {
  let extent = 1;
  for (const point of points) {
    const thetaRadians = (point.thetaDegrees * Math.PI) / 180;
    extent = Math.max(
      extent,
      Math.abs(point.radius * Math.cos(thetaRadians)),
      Math.abs(point.z),
      Math.abs(point.radius * Math.sin(thetaRadians))
    );
  }
  return extent;
}

function formatMeasurement(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function formatScale(value: number) {
  return value.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

class ViewerStatusStore {
  private error: string | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.error;

  getServerSnapshot = () => null;

  clearError() {
    if (this.error === null) {
      return;
    }
    this.error = null;
    this.listeners.forEach((listener) => listener());
  }

  setError(error: string) {
    this.error = error;
    this.listeners.forEach((listener) => listener());
  }
}

export default function CoordinatePlot3D({
  points,
  scale,
  isScaleCalibrated,
  measurementUnit,
  showStlPreview = false,
  isScanActive = false,
  onCalibrationChange,
  onToggleStlPreview,
}: CoordinatePlot3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewCubeBodyRef = useRef<HTMLDivElement>(null);
  const pointsGroupRef = useRef<THREE.Group | null>(null);
  const pointsMaterialRef = useRef<THREE.PointsMaterial | null>(null);
  const stlPreviewGroupRef = useRef<THREE.Group | null>(null);
  const measurementGroupRef = useRef<THREE.Group | null>(null);
  const renderRef = useRef<(() => void) | null>(null);
  const setStandardViewRef = useRef<(view: StandardView) => void>(() => {});
  const setSnapViewRef = useRef<(direction: THREE.Vector3) => void>(() => {});
  const rotateViewRef = useRef<(rotation: ViewRotation) => void>(() => {});
  const fitViewRef = useRef<() => void>(() => {});
  const measureModeRef = useRef(false);
  const onMeasureHitRef = useRef<(point: THREE.Vector3) => void>(() => {});
  const statusStore = useMemo(() => new ViewerStatusStore(), []);
  const viewerError = useSyncExternalStore(
    statusStore.subscribe,
    statusStore.getSnapshot,
    statusStore.getServerSnapshot
  );
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [isRecalibrating, setIsRecalibrating] = useState(false);
  const [referenceDistance, setReferenceDistance] = useState('');
  const [referenceUnit, setReferenceUnit] = useState<MeasurementUnit>('mm');
  const [calibrationError, setCalibrationError] = useState<string | null>(null);
  const [showPoints, setShowPoints] = useState(true);
  const [pointSize, setPointSize] = useState(5);
  const [pointColor, setPointColor] = useState('#2563eb');
  const [modelColor, setModelColor] = useState('#5b8fd1');
  const [modelOpacity, setModelOpacity] = useState(0.45);
  const pointAppearanceRef = useRef({ color: pointColor, size: pointSize });
  const modelAppearanceRef = useRef({ color: modelColor, opacity: modelOpacity });
  const [measureSelection, setMeasureSelection] = useState<MeasureSelection>({
    sourcePoints: points,
    points: [],
  });
  const measureSelectionRef = useRef(measureSelection);
  useEffect(() => {
    pointAppearanceRef.current = { color: pointColor, size: pointSize };
    modelAppearanceRef.current = { color: modelColor, opacity: modelOpacity };
  }, [modelColor, modelOpacity, pointColor, pointSize]);
  const selectedMeasurePoints = useMemo(
    () => measureSelection.sourcePoints === points ? measureSelection.points : [],
    [measureSelection, points]
  );
  const pointCloudExtent = useMemo(() => getPointCloudExtent(points), [points]);
  const scaleValue = Number(scale);
  const isScaleValid = scale.trim() !== '' && Number.isFinite(scaleValue) && scaleValue > 0;
  const measurementDeltas = selectedMeasurePoints.length === 2 && isScaleCalibrated && isScaleValid
    ? (() => {
      const [first, second] = selectedMeasurePoints;
      const conversion = scaleValue / MEASUREMENT_UNIT_IN_MM[measurementUnit];
      const x = Math.abs(second.x - first.x) * pointCloudExtent * conversion;
      const y = Math.abs(second.z - first.z) * pointCloudExtent * conversion;
      const z = Math.abs(second.y - first.y) * pointCloudExtent * conversion;
      const minimum = first.distanceTo(second) * pointCloudExtent * conversion;
      return { x, y, z, total: Math.hypot(x, y, z), minimum };
    })()
    : null;

  const recordMeasurementPoint = useCallback((point: THREE.Vector3) => {
    const currentPoints = measureSelectionRef.current.sourcePoints === points
      ? measureSelectionRef.current.points
      : [];
    const selectedPoints = [...currentPoints, point].slice(-2);
    const selection = { sourcePoints: points, points: selectedPoints };
    measureSelectionRef.current = selection;
    setMeasureSelection(selection);
    if (selectedPoints.length === 2) {
      setIsMeasuring(false);
      if (!isScaleCalibrated || isRecalibrating) {
        setReferenceDistance('');
        setReferenceUnit('mm');
        setCalibrationError(null);
        setIsCalibrating(true);
        setIsRecalibrating(false);
      }
    }
  }, [isRecalibrating, isScaleCalibrated, points]);

  function clearMeasurementSelection() {
    const selection = { sourcePoints: points, points: [] };
    measureSelectionRef.current = selection;
    setMeasureSelection(selection);
  }

  useEffect(() => {
    if (!isMeasuring && selectedMeasurePoints.length === 0) {
      return;
    }

    function handleMeasurementKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' && event.code !== 'Space') {
        return;
      }

      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
      }
      const selection = { sourcePoints: points, points: [] };
      measureSelectionRef.current = selection;
      setMeasureSelection(selection);
      setIsMeasuring(false);
      setIsCalibrating(false);
      setIsRecalibrating(false);
      setCalibrationError(null);
    }

    window.addEventListener('keydown', handleMeasurementKeyDown);
    return () => window.removeEventListener('keydown', handleMeasurementKeyDown);
  }, [isMeasuring, points, selectedMeasurePoints.length]);

  function toggleMeasurementMode() {
    setIsCalibrating(false);
    setIsRecalibrating(false);
    setCalibrationError(null);
    if (isMeasuring) {
      setIsMeasuring(false);
      clearMeasurementSelection();
    } else {
      clearMeasurementSelection();
      setIsMeasuring(true);
    }
  }

  function toggleStlPreview() {
    if (showStlPreview) {
      setIsMeasuring(false);
      setIsCalibrating(false);
      setIsRecalibrating(false);
      clearMeasurementSelection();
    }
    onToggleStlPreview?.();
  }

  function handleCalibrationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const enteredDistance = Number(referenceDistance);
    const selectedPoints = selectedMeasurePoints;
    if (selectedPoints.length !== 2 || !Number.isFinite(enteredDistance) || enteredDistance <= 0) {
      setCalibrationError('Enter a positive distance between the selected points.');
      return;
    }

    const coordinateDistance = selectedPoints[0].distanceTo(selectedPoints[1]) *
      getPointCloudExtent(points);
    if (!Number.isFinite(coordinateDistance) || coordinateDistance <= 0) {
      setCalibrationError('The selected points do not provide a usable reference distance.');
      return;
    }

    const scaleInMillimeters = enteredDistance *
      MEASUREMENT_UNIT_IN_MM[referenceUnit] / coordinateDistance;
    if (!Number.isFinite(scaleInMillimeters) || scaleInMillimeters <= 0) {
      setCalibrationError('Could not calculate a valid scale from those points.');
      return;
    }

    onCalibrationChange(String(scaleInMillimeters), referenceUnit);
    setIsCalibrating(false);
    setCalibrationError(null);
  }

  function cancelCalibration() {
    setIsCalibrating(false);
    setIsRecalibrating(false);
    setCalibrationError(null);
    clearMeasurementSelection();
  }

  function restartCalibration() {
    setIsCalibrating(false);
    setIsRecalibrating(true);
    setCalibrationError(null);
    clearMeasurementSelection();
    setIsMeasuring(true);
  }

  useEffect(() => {
    measureModeRef.current = isMeasuring;
    onMeasureHitRef.current = recordMeasurementPoint;
  }, [isMeasuring, recordMeasurementPoint]);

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
    const axesHelper = new THREE.AxesHelper(1.15);
    axesHelper.rotation.x = -Math.PI / 2;
    scene.add(axesHelper);
    scene.add(new THREE.AmbientLight('#ffffff', 1.5));
    const keyLight = new THREE.DirectionalLight('#ffffff', 2);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);

    const pointsGroup = new THREE.Group();
    pointsGroupRef.current = pointsGroup;
    scene.add(pointsGroup);
    const stlPreviewGroup = new THREE.Group();
    stlPreviewGroupRef.current = stlPreviewGroup;
    scene.add(stlPreviewGroup);
    const measurementGroup = new THREE.Group();
    measurementGroupRef.current = measurementGroup;
    scene.add(measurementGroup);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(3, 2.5, 3);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(renderer.domElement);
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    function handleViewerClick(event: MouseEvent) {
      if (!measureModeRef.current || event.button !== 0) {
        return;
      }

      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
      );
      raycaster.setFromCamera(pointer, camera);
      const intersections = raycaster.intersectObjects(stlPreviewGroup.children, true);
      if (intersections.length > 0) {
        onMeasureHitRef.current(intersections[0].point.clone());
      }
    }

    renderer.domElement.addEventListener('click', handleViewerClick);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.target.set(0, 0, 0);

    let animationFrame: number | null = null;
    function updateViewCube() {
      const body = viewCubeBodyRef.current;
      if (!body) {
        return;
      }

      const offset = camera.position.clone().sub(controls.target);
      const azimuth = Math.atan2(offset.x, offset.z);
      const elevation = Math.atan2(offset.y, Math.hypot(offset.x, offset.z));
      body.style.transform = `rotateX(${-elevation}rad) rotateY(${-azimuth}rad)`;
    }

    function render() {
      updateViewCube();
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

    const setCameraDirection = (direction: THREE.Vector3) => {
      const bounds = new THREE.Box3();
      bounds.expandByObject(pointsGroup);
      bounds.expandByObject(stlPreviewGroup);
      const target = bounds.isEmpty()
        ? controls.target.clone()
        : bounds.getCenter(new THREE.Vector3());
      const distance = Math.max(camera.position.distanceTo(controls.target), 0.1);

      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(direction.clone().normalize(), distance);
      controls.update();
      render();
    };
    setStandardViewRef.current = (view) => {
      setCameraDirection(STANDARD_VIEWS[view]);
    };
    setSnapViewRef.current = (direction) => setCameraDirection(direction);
    fitViewRef.current = () => {
      const bounds = new THREE.Box3();
      bounds.expandByObject(pointsGroup);
      bounds.expandByObject(stlPreviewGroup);
      const target = bounds.isEmpty()
        ? new THREE.Vector3()
        : bounds.getCenter(new THREE.Vector3());
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const direction = new THREE.Vector3(1, 0.8, 1).normalize();

      const radius = Math.max(sphere.radius, 0.1);
      const fitDistance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(direction, fitDistance);
      controls.update();
      render();
    };
    rotateViewRef.current = (rotation) => {
      const target = controls.target;
      const offset = camera.position.clone().sub(target);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      if (rotation === 'left') {
        spherical.theta -= Math.PI / 4;
      } else if (rotation === 'right') {
        spherical.theta += Math.PI / 4;
      } else if (rotation === 'up') {
        spherical.phi -= Math.PI / 12;
      } else {
        spherical.phi += Math.PI / 12;
      }
      spherical.makeSafe();
      camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(spherical));
      controls.update();
      render();
    };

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
      renderer.domElement.removeEventListener('click', handleViewerClick);
      renderer.dispose();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.Points ||
          object instanceof THREE.Line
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
      stlPreviewGroupRef.current = null;
      measurementGroupRef.current = null;
      renderRef.current = null;
      setStandardViewRef.current = () => {};
      setSnapViewRef.current = () => {};
      rotateViewRef.current = () => {};
      fitViewRef.current = () => {};
    };
  }, [statusStore]);

  useEffect(() => {
    const pointsGroup = pointsGroupRef.current;
    if (!pointsGroup) {
      return;
    }

    clearRenderableGroup(pointsGroup);
    if (!showPoints || points.length === 0) {
      pointsMaterialRef.current = null;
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
    const extent = getPointCloudExtent(points);

    const positions = new Float32Array(cartesianPoints.length * 3);
    cartesianPoints.forEach((point, index) => {
      const offset = index * 3;
      positions[offset] = point.x / extent;
      positions[offset + 1] = point.y / extent;
      positions[offset + 2] = point.z / extent;
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const appearance = pointAppearanceRef.current;
    const material = new THREE.PointsMaterial({
      color: appearance.color,
      size: appearance.size,
      sizeAttenuation: false,
    });
    pointsMaterialRef.current = material;
    pointsGroup.add(new THREE.Points(geometry, material));
    renderRef.current?.();
  }, [points, showPoints]);

  useEffect(() => {
    const stlPreviewGroup = stlPreviewGroupRef.current;
    if (!stlPreviewGroup) {
      return;
    }
    clearRenderableGroup(stlPreviewGroup);
    statusStore.clearError();
    if (!showStlPreview || isScanActive || points.length === 0) {
      renderRef.current?.();
      return;
    }

    let disposed = false;
    try {
      const stlBlob = createPrintableStl(points, 1);
      const extent = getPointCloudExtent(points);
      void stlBlob.arrayBuffer()
        .then((buffer) => {
          if (disposed) {
            return;
          }

          const geometry = new STLLoader().parse(buffer);
          geometry.scale(1 / extent, 1 / extent, 1 / extent);
          geometry.computeVertexNormals();
          const appearance = modelAppearanceRef.current;
          const mesh = new THREE.Mesh(
            geometry,
            new THREE.MeshStandardMaterial({
              color: appearance.color,
              roughness: 0.65,
              transparent: true,
              opacity: appearance.opacity,
              depthWrite: false,
              side: THREE.DoubleSide,
            })
          );
          stlPreviewGroup.add(mesh);
          renderRef.current?.();
        })
        .catch((error: unknown) => {
          if (disposed) {
            return;
          }
          console.error('Could not render the STL model preview.', error);
          statusStore.setError(
            error instanceof Error ? error.message : 'The STL model preview could not be created.'
          );
        });
    } catch (error) {
      console.error('Could not create the STL model preview.', error);
      statusStore.setError(
        error instanceof Error ? error.message : 'The STL model preview could not be created.'
      );
    }
    return () => {
      disposed = true;
    };
  }, [isScanActive, points, showStlPreview, statusStore]);

  useEffect(() => {
    const material = pointsMaterialRef.current;
    if (material) {
      material.size = pointSize;
      material.color.set(pointColor);
      renderRef.current?.();
    }
  }, [pointColor, pointSize]);

  useEffect(() => {
    stlPreviewGroupRef.current?.traverse((object) => {
      if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) {
        object.material.color.set(modelColor);
        object.material.opacity = modelOpacity;
        renderRef.current?.();
      }
    });
  }, [modelColor, modelOpacity]);

  useEffect(() => {
    const measurementGroup = measurementGroupRef.current;
    if (!measurementGroup) {
      return;
    }
    clearRenderableGroup(measurementGroup);
    for (const point of selectedMeasurePoints) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 16, 12),
        new THREE.MeshBasicMaterial({ color: '#e11d48' })
      );
      marker.position.copy(point);
      measurementGroup.add(marker);
    }
    if (selectedMeasurePoints.length === 2) {
      const [first, second] = selectedMeasurePoints;
      const directGeometry = new THREE.BufferGeometry().setFromPoints([first, second]);
      const directLine = new THREE.Line(
        directGeometry,
        new THREE.LineDashedMaterial({
          color: '#111827',
          dashSize: 0.012,
          gapSize: 0.028,
        })
      );
      directLine.computeLineDistances();
      measurementGroup.add(directLine);

      const xCorner = new THREE.Vector3(second.x, first.y, first.z);
      const yCorner = new THREE.Vector3(second.x, first.y, second.z);
      const segments = [
        { start: first, end: xCorner, color: '#b42318' },
        { start: xCorner, end: yCorner, color: '#15803d' },
        { start: yCorner, end: second, color: '#1d4ed8' },
      ];

      for (const segment of segments) {
        if (segment.start.distanceToSquared(segment.end) === 0) {
          continue;
        }

        const geometry = new THREE.BufferGeometry().setFromPoints([
          segment.start,
          segment.end,
        ]);
        const line = new THREE.Line(
          geometry,
          new THREE.LineDashedMaterial({
            color: segment.color,
            dashSize: 0.04,
            gapSize: 0.025,
          })
        );
        line.computeLineDistances();
        measurementGroup.add(line);
      }
    }
    renderRef.current?.();
  }, [selectedMeasurePoints]);

  function handleCubeFaceRegion(
    face: StandardView,
    horizontal: CubeFaceRegion['horizontal'],
    vertical: CubeFaceRegion['vertical']
  ) {
    const targetFace = face === 'top'
      ? 'bottom'
      : face === 'bottom'
        ? 'top'
        : face;

    if (horizontal === 0 && vertical === 0) {
      setStandardViewRef.current(targetFace);
      return;
    }

    const frame = CUBE_FACE_FRAMES[targetFace];
    const direction = frame.normal.clone()
      .addScaledVector(frame.right, horizontal)
      .addScaledVector(frame.up, vertical);
    setSnapViewRef.current(direction);
  }

  function renderCubeFace(face: StandardView) {
    const faceLabel = face === 'top'
      ? 'Bottom'
      : face === 'bottom'
        ? 'Top'
        : `${face[0].toUpperCase()}${face.slice(1)}`;

    return (
      <div className={`ViewCubeFace ViewCubeFace--${face}`} key={face}>
        {CUBE_FACE_REGIONS.map((region) => (
          <button
            className={`ViewCubeHotspot ViewCubeHotspot--${region.id}`}
            key={region.id}
            type="button"
            aria-label={`${faceLabel} ${region.description} view`}
            onClick={() => handleCubeFaceRegion(face, region.horizontal, region.vertical)}
          >
            {region.id === 'center' ? faceLabel : null}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="CoordinatePlotWorkspace">
      <div className="CoordinatePlot" ref={containerRef}>
        {viewerError ? (
          <p className="CoordinatePlotError" role="alert">{viewerError}</p>
        ) : showStlPreview && isScanActive ? (
          <p className="CoordinatePlotEmpty">Complete or stop the scan to preview the STL model.</p>
        ) : points.length === 0 ? (
          <p className="CoordinatePlotEmpty">
            {showStlPreview
              ? 'Add coordinates to generate an STL model.'
              : 'Add coordinates to see them here.'}
          </p>
        ) : null}
      </div>
      <div className="ViewCube" role="group" aria-label="3D orientation controls">
        <button
          className="ViewCubeRotate ViewCubeRotate--up"
          type="button"
          aria-label="Rotate view upward"
          onClick={() => rotateViewRef.current('up')}
        >
          ↑
        </button>
        <button
          className="ViewCubeRotate ViewCubeRotate--down"
          type="button"
          aria-label="Rotate view downward"
          onClick={() => rotateViewRef.current('down')}
        >
          ↓
        </button>
        <button
          className="ViewCubeRotate ViewCubeRotate--left"
          type="button"
          aria-label="Rotate view left"
          onClick={() => rotateViewRef.current('left')}
        >
          ←
        </button>
        <button
          className="ViewCubeRotate ViewCubeRotate--right"
          type="button"
          aria-label="Rotate view right"
          onClick={() => rotateViewRef.current('right')}
        >
          →
        </button>
        <div className="ViewCubeBody" ref={viewCubeBodyRef}>
          {(['front', 'back', 'left', 'right', 'top', 'bottom'] as const).map(renderCubeFace)}
          <div className="ViewCubeAxes" role="img" aria-label="X red, Y green, Z blue">
            <span className="ViewCubeAxisLine ViewCubeAxisLine--x"><span>X</span></span>
            <span className="ViewCubeAxisLine ViewCubeAxisLine--y"><span>Y</span></span>
            <span className="ViewCubeAxisLine ViewCubeAxisLine--z"><span>Z</span></span>
          </div>
        </div>
      </div>
      <div className="CoordinatePlotTools" role="group" aria-label="3D view controls">
        <div className="CoordinatePlotButtons">
          <div className="StlMeasureControls" role="group" aria-label="STL preview and measurement">
            <button
              className="StlPreviewToggle"
              type="button"
              aria-pressed={showStlPreview}
              disabled={points.length === 0 || isScanActive}
              onClick={toggleStlPreview}
            >
              {showStlPreview ? 'Hide model' : 'Show model'}
            </button>
            {showStlPreview && !isScanActive && points.length > 0 && !viewerError && (
              <button
                className="MeasureToolButton"
                type="button"
                aria-pressed={isMeasuring}
                aria-keyshortcuts="Escape Space"
                onClick={toggleMeasurementMode}
                aria-label={
                  isMeasuring
                    ? 'Cancel distance measurement'
                    : 'Select two points on the STL to measure distance'
                }
                title={isMeasuring ? 'Cancel measurement' : 'Select 2 points to measure'}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 9.5h15a2 2 0 0 1 2 2v6H5a3 3 0 0 1-3-3v-2a3 3 0 0 1 2-3Z" />
                  <path d="M7 17.5v-3m3 3v-2m3 2v-3m3 3v-2m3 2v-3" />
                  <path d="M6 9.5V7a3 3 0 0 1 3-3h5a3 3 0 0 1 3 3v2.5" />
                  <circle cx="9" cy="7" r="1" />
                </svg>
              </button>
            )}
          </div>
          <button
            className="StlPreviewToggle"
            type="button"
            aria-pressed={showPoints}
            disabled={points.length === 0}
            onClick={() => setShowPoints((visible) => !visible)}
          >
            {showPoints ? 'Hide points' : 'Show points'}
          </button>
          <button
            className="StlPreviewToggle"
            type="button"
            disabled={points.length === 0}
            onClick={() => fitViewRef.current()}
            aria-label="Fit model and reset camera view"
            title="Fit model and reset camera view"
          >
            Fit view
          </button>
          {isScaleCalibrated && (
            <button
              className="StlPreviewToggle"
              type="button"
              aria-label="Edit scale by selecting two new reference points"
              title={`Current scale: ${formatScale(scaleValue)} mm per coordinate unit; click to select a new reference distance`}
              onClick={restartCalibration}
            >
              Edit scale
            </button>
          )}
          <details className="CoordinatePlotAppearance">
            <summary>Appearance</summary>
              <div>
                <label>
                  Point size
                  <input
                    type="range"
                    min="1"
                    max="12"
                    step="1"
                    value={pointSize}
                    onChange={(event) => setPointSize(Number(event.target.value))}
                  />
                </label>
                <label>
                  Point color
                  <input
                    type="color"
                    value={pointColor}
                    onChange={(event) => setPointColor(event.target.value)}
                  />
                </label>
                <label>
                  Model opacity
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={modelOpacity}
                    onChange={(event) => setModelOpacity(Number(event.target.value))}
                  />
                </label>
                <label>
                  Model color
                  <input
                    type="color"
                    value={modelColor}
                    onChange={(event) => setModelColor(event.target.value)}
                  />
                </label>
              </div>
          </details>
        </div>
      </div>
      {isMeasuring && selectedMeasurePoints.length < 2 && (
        <output className="CoordinatePlotMeasurement" aria-live="polite">
          {selectedMeasurePoints.length === 0
            ? 'Select the first point on the STL.'
            : 'Select the second point on the STL.'}
        </output>
      )}
      {isCalibrating && selectedMeasurePoints.length === 2 && (
        <form
          className="CoordinatePlotMeasurement CoordinatePlotCalibration"
          aria-labelledby="CoordinatePlotCalibrationTitle"
          onSubmit={handleCalibrationSubmit}
        >
          <strong id="CoordinatePlotCalibrationTitle">Enter the known distance</strong>
          <label htmlFor="CoordinatePlotReferenceDistance">
            Distance between the selected points
          </label>
          <div className="CoordinatePlotCalibrationFields">
            <input
              id="CoordinatePlotReferenceDistance"
              type="number"
              min="0.001"
              step="any"
              required
              autoFocus
              value={referenceDistance}
              onChange={(event) => {
                setReferenceDistance(event.target.value);
                setCalibrationError(null);
              }}
            />
            <select
              aria-label="Distance unit"
              value={referenceUnit}
              onChange={(event) => {
                if (isMeasurementUnit(event.target.value)) {
                  setReferenceUnit(event.target.value);
                  setCalibrationError(null);
                }
              }}
            >
              <option value="mm">mm</option>
              <option value="cm">cm</option>
              <option value="in">in</option>
            </select>
          </div>
          {calibrationError && (
            <span className="CoordinatePlotCalibrationError" role="alert">
              {calibrationError}
            </span>
          )}
          <div className="CoordinatePlotCalibrationActions">
            <button type="submit">Apply calibration</button>
            <button type="button" onClick={cancelCalibration}>Cancel</button>
          </div>
        </form>
      )}
      {selectedMeasurePoints.length === 2 && isScaleCalibrated && !isScaleValid && !isCalibrating && (
        <output className="CoordinatePlotMeasurement" aria-live="polite">
          Enter a valid scale in the STL export settings to show measurements.
        </output>
      )}
      {measurementDeltas !== null && !isCalibrating && (
        <div className="CoordinatePlotMeasurement" role="status" aria-live="polite">
          <span className="CoordinatePlotMeasurementAxis CoordinatePlotMeasurementAxis--x">
            ΔX: {formatMeasurement(measurementDeltas.x)} {measurementUnit}
          </span>
          <span className="CoordinatePlotMeasurementAxis CoordinatePlotMeasurementAxis--y">
            ΔY: {formatMeasurement(measurementDeltas.y)} {measurementUnit}
          </span>
          <span className="CoordinatePlotMeasurementAxis CoordinatePlotMeasurementAxis--z">
            ΔZ: {formatMeasurement(measurementDeltas.z)} {measurementUnit}
          </span>
          <strong className="CoordinatePlotMeasurementTotal">
            Total: {formatMeasurement(measurementDeltas.total)} {measurementUnit}
          </strong>
          <span className="CoordinatePlotMeasurementMinimum">
            Minimum distance: {formatMeasurement(measurementDeltas.minimum)} {measurementUnit}
          </span>
          <div className="CoordinatePlotMeasurementScale">
            <span>Scale: {formatScale(scaleValue)} mm/unit</span>
          </div>
        </div>
      )}
    </div>
  );
}
