import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js'
import type { CardItem } from './cardData'
import CoordinatePlot3D from './CoordinatePlot3D'
import { parseCoordinates, type CylindricalPoint } from './coordinateUtils'
import { createPrintableGeometry, createPrintableStl } from './stlExport'
import { useBluetoothConnection } from './BluetoothConnectionContext'

type ProjectWorkspaceProps = {
  project: CardItem;
};

type CoordinateState = {
  text: string;
  points: CylindricalPoint[];
  error: string | null;
};

type LegacyCoordinateEntry = {
  id: string;
  radius: string;
  theta: string;
  z: string;
};

type ScanStatus = 'idle' | 'scanning' | 'paused' | 'stopped' | 'completed' | 'error';
type WorkspaceTab = 'scan' | 'coordinates';
type ModelExportFormat = 'stl' | 'obj' | 'ply' | 'glb';
type MeasurementUnit = 'mm' | 'cm' | 'in';
type ScaleCalibration = {
  scale: string;
  calibrated: boolean;
  unit: MeasurementUnit;
};

const DEFAULT_SCALE_CALIBRATION: ScaleCalibration = {
  scale: '1',
  calibrated: false,
  unit: 'mm',
};

function isMeasurementUnit(value: unknown): value is MeasurementUnit {
  return value === 'mm' || value === 'cm' || value === 'in';
}

function getScanQuality(points: CylindricalPoint[]) {
  if (points.length === 0) {
    return null;
  }

  const angles = [...new Set(points.map(({ thetaDegrees }) => {
    const normalized = ((thetaDegrees % 360) + 360) % 360;
    return Math.round(normalized * 10) / 10 % 360;
  }))].sort((first, second) => first - second);

  if (angles.length < 3) {
    return 'At least three distinct scan angles are needed to create a model.';
  }

  const gaps = angles.map((angle, index) => {
    const nextAngle = angles[(index + 1) % angles.length];
    return (nextAngle - angle + 360) % 360;
  });
  const sortedGaps = [...gaps].sort((first, second) => first - second);
  const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)];
  const largestGap = sortedGaps[sortedGaps.length - 1];
  const coverage = 360 - largestGap;
  const hasLargeGap = largestGap > medianGap * 2.5;

  return hasLargeGap || coverage < 330
    ? 'Possible missing scan coverage. The model may contain gaps or fail to export.'
    : null;
}

function loadScaleCalibration(projectId: string): { calibration: ScaleCalibration; error: string | null } {
  const storageKey = `scanner-project-scale-calibration-${projectId}`;
  try {
    const savedCalibration = localStorage.getItem(storageKey);
    if (savedCalibration === null) {
      return { calibration: DEFAULT_SCALE_CALIBRATION, error: null };
    }

    const parsed: unknown = JSON.parse(savedCalibration);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('scale' in parsed) ||
      typeof parsed.scale !== 'string' ||
      !Number.isFinite(Number(parsed.scale)) ||
      Number(parsed.scale) <= 0 ||
      !('calibrated' in parsed) ||
      typeof parsed.calibrated !== 'boolean' ||
      !('unit' in parsed) ||
      !isMeasurementUnit(parsed.unit)
    ) {
      throw new Error('Saved scale calibration has an invalid format.');
    }

    return {
      calibration: {
        scale: parsed.scale,
        calibrated: parsed.calibrated,
        unit: parsed.unit,
      },
      error: null,
    };
  } catch (error) {
    console.error(`Could not load scale calibration for project ${projectId}.`, error);
    return {
      calibration: DEFAULT_SCALE_CALIBRATION,
      error: 'Saved scale calibration could not be loaded.',
    };
  }
}

function isModelExportFormat(value: string): value is ModelExportFormat {
  return value === 'stl' || value === 'obj' || value === 'ply' || value === 'glb';
}

async function createModelExportBlob(
  format: ModelExportFormat,
  points: CylindricalPoint[],
  scale: number
): Promise<Blob> {
  if (format === 'stl') {
    return createPrintableStl(points, scale);
  }

  const geometry = createPrintableGeometry(points, scale);
  const material = new THREE.MeshStandardMaterial({ color: 0x5b8fd1 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Scanned Model';
  mesh.updateMatrixWorld(true);

  try {
    switch (format) {
      case 'obj':
        return new Blob([new OBJExporter().parse(mesh)], { type: 'text/plain' });
      case 'ply': {
        const plyData = new PLYExporter().parse(mesh, () => {}, { binary: true });
        if (plyData === null) {
          throw new Error('The PLY model could not be generated.');
        }
        return new Blob([plyData], { type: 'application/octet-stream' });
      }
      case 'glb': {
        const glbData = await new GLTFExporter().parseAsync(mesh, { binary: true });
        if (!(glbData instanceof ArrayBuffer)) {
          throw new Error('The GLB model could not be generated.');
        }
        return new Blob([glbData], { type: 'model/gltf-binary' });
      }
      default: {
        const exhaustiveFormat: never = format;
        throw new Error(`Unsupported model format: ${exhaustiveFormat}`);
      }
    }
  } finally {
    geometry.dispose();
    material.dispose();
  }
}

function formatDuration(milliseconds: number | null, roundUp = false): string {
  if (milliseconds === null || !Number.isFinite(milliseconds)) {
    return '--:--';
  }

  const totalSeconds = Math.max(0, roundUp
    ? Math.ceil(milliseconds / 1000)
    : Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function isLegacyCoordinateEntry(value: unknown): value is LegacyCoordinateEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'radius' in value &&
    typeof value.radius === 'string' &&
    'theta' in value &&
    typeof value.theta === 'string' &&
    'z' in value &&
    typeof value.z === 'string'
  );
}

function loadCoordinates(projectId: string): CoordinateState {
  const textStorageKey = `scanner-project-coordinate-text-${projectId}`;
  const legacyStorageKey = `scanner-project-coordinates-${projectId}`;

  try {
    const savedText = localStorage.getItem(textStorageKey);
    if (savedText !== null) {
      const parsed = parseCoordinates(savedText);
      return { text: savedText, points: parsed.points, error: parsed.error };
    }

    const savedEntries = localStorage.getItem(legacyStorageKey);
    if (savedEntries === null) {
      return { text: '', points: [], error: null };
    }

    const parsedEntries: unknown = JSON.parse(savedEntries);
    if (!Array.isArray(parsedEntries) || !parsedEntries.every(isLegacyCoordinateEntry)) {
      throw new Error('Saved coordinates have an invalid format.');
    }

    const text = parsedEntries
      .map(({ radius, theta, z }) => `${radius}, ${theta}, ${z}`)
      .join('\n');
    const parsed = parseCoordinates(text);
    return { text, points: parsed.points, error: parsed.error };
  } catch (error) {
    console.error(`Could not load coordinates for project ${projectId}.`, error);
    return { text: '', points: [], error: 'Saved coordinates could not be loaded.' };
  }
}

export default function ProjectWorkspace({ project }: ProjectWorkspaceProps) {
  const storageKey = `scanner-project-coordinate-text-${project.id}`;
  const {
    connectionState,
    deviceName,
    startPointStream,
    pausePointStream,
    resumePointStream,
    stopPointStream,
  } = useBluetoothConnection();
  const [coordinateState, setCoordinateState] = useState(() => loadCoordinates(project.id));
  const coordinateStateRef = useRef(coordinateState);
  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [scanCommandPending, setScanCommandPending] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [generatedPointCount, setGeneratedPointCount] = useState(0);
  const generatedPointCountRef = useRef(0);
  const pendingPointsRef = useRef<CylindricalPoint[]>([]);
  const maxScannedAngleRef = useRef(0);
  const firstObservedAngleRef = useRef<number | null>(null);
  const lastObservedAngleRef = useRef<number | null>(null);
  const lastObservedAngleStepRef = useRef<number | null>(null);
  const scanCompletionTimeoutRef = useRef<number | null>(null);
  const scanCompletedRef = useRef(false);
  const completeScanRef = useRef<() => void>(() => {});
  const [maxScannedAngle, setMaxScannedAngle] = useState(0);
  const [elapsedScanMs, setElapsedScanMs] = useState(0);
  const elapsedScanMsRef = useRef(0);
  const activeScanStartedAtRef = useRef<number | null>(null);
  const lastStorageWriteAtRef = useRef(0);
  const [loadedScaleCalibration] = useState(() => loadScaleCalibration(project.id));
  const [scaleCalibration, setScaleCalibration] = useState(loadedScaleCalibration.calibration);
  const [scalePersistenceError, setScalePersistenceError] = useState(loadedScaleCalibration.error);
  const [stlError, setStlError] = useState<string | null>(null);
  const [isStlScaleOpen, setIsStlScaleOpen] = useState(false);
  const [modelExportFormat, setModelExportFormat] = useState<ModelExportFormat>('stl');
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<WorkspaceTab>('scan');
  const [showStlPreview, setShowStlPreview] = useState(false);
  const scanTabRef = useRef<HTMLButtonElement>(null);
  const coordinatesTabRef = useRef<HTMLButtonElement>(null);
  const stlExportTriggerRef = useRef<HTMLButtonElement>(null);
  const modelFormatSelectRef = useRef<HTMLSelectElement>(null);
  const stlScaleInputRef = useRef<HTMLInputElement>(null);
  const stlDialogCancelRef = useRef<HTMLButtonElement>(null);

  function updateScaleCalibration(updates: Partial<ScaleCalibration>) {
    const updatedCalibration = { ...scaleCalibration, ...updates };
    setScaleCalibration(updatedCalibration);
    if (!Number.isFinite(Number(updatedCalibration.scale)) || Number(updatedCalibration.scale) <= 0) {
      return;
    }

    try {
      localStorage.setItem(
        `scanner-project-scale-calibration-${project.id}`,
        JSON.stringify(updatedCalibration)
      );
      setScalePersistenceError(null);
    } catch (error) {
      console.error(`Could not save scale calibration for project ${project.id}.`, error);
      setScalePersistenceError('Scale calibration could not be saved in this browser.');
    }
  }

  function handleWorkspaceTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let nextTab: WorkspaceTab | null = null;
    const tabs: WorkspaceTab[] = ['scan', 'coordinates'];
    const currentTabIndex = tabs.indexOf(activeWorkspaceTab);
    if (event.key === 'ArrowRight') {
      nextTab = tabs[(currentTabIndex + 1) % tabs.length];
    } else if (event.key === 'ArrowLeft') {
      nextTab = tabs[(currentTabIndex + tabs.length - 1) % tabs.length];
    } else if (event.key === 'End') {
      nextTab = 'coordinates';
    } else if (event.key === 'Home') {
      nextTab = 'scan';
    }

    if (nextTab) {
      event.preventDefault();
      setActiveWorkspaceTab(nextTab);
      const nextTabRef = nextTab === 'scan' ? scanTabRef : coordinatesTabRef;
      nextTabRef.current?.focus();
    }
  }

  function getCurrentElapsedScanMs() {
    const activeStartedAt = activeScanStartedAtRef.current;
    return elapsedScanMsRef.current +
      (activeStartedAt === null ? 0 : Date.now() - activeStartedAt);
  }

  function captureElapsedScanTime() {
    const elapsed = getCurrentElapsedScanMs();
    elapsedScanMsRef.current = elapsed;
    activeScanStartedAtRef.current = null;
    setElapsedScanMs(elapsed);
  }

  function closeStlScaleDialog() {
    setIsStlScaleOpen(false);
    stlExportTriggerRef.current?.focus();
  }

  function handleStlDialogKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeStlScaleDialog();
      return;
    }

    if (
      event.key === 'Tab' &&
      event.shiftKey &&
      document.activeElement === modelFormatSelectRef.current
    ) {
      event.preventDefault();
      stlDialogCancelRef.current?.focus();
    } else if (
      event.key === 'Tab' &&
      !event.shiftKey &&
      document.activeElement === stlDialogCancelRef.current
    ) {
      event.preventDefault();
      modelFormatSelectRef.current?.focus();
    }
  }

  function updateCoordinateState(updatedState: CoordinateState) {
    coordinateStateRef.current = updatedState;
    setCoordinateState(updatedState);
  }

  function updateCoordinatesFromText(text: string, showParseError = false) {
    const currentState = coordinateStateRef.current;
    const parsed = parseCoordinates(text);
    if (parsed.error) {
      updateCoordinateState({
        ...currentState,
        text,
        error: showParseError ? parsed.error : null,
      });
      return;
    }

    try {
      localStorage.setItem(storageKey, text);
      updateCoordinateState({ text, points: parsed.points, error: null });
    } catch (error) {
      console.error(`Could not save coordinates for project ${project.id}.`, error);
      updateCoordinateState({
        text,
        points: parsed.points,
        error: 'Coordinates could not be saved.',
      });
    }
  }

  const flushIncomingPoints = useCallback((persist = false) => {
    const batch = pendingPointsRef.current.splice(0);
    if (batch.length > 0) {
      const currentState = coordinateStateRef.current;
      const lines = batch.map(({ radius, thetaDegrees, z }) =>
        `${radius}, ${thetaDegrees}, ${z}`
      );
      const existingText = currentState.text.trimEnd();
      const updatedState: CoordinateState = {
        text: `${existingText}${existingText ? '\n' : ''}${lines.join('\n')}`,
        points: [...currentState.points, ...batch],
        error: null,
      };
      coordinateStateRef.current = updatedState;
      setCoordinateState(updatedState);

      const updatedCount = generatedPointCountRef.current + batch.length;
      generatedPointCountRef.current = updatedCount;
      setGeneratedPointCount(updatedCount);

      let updatedMaxAngle = maxScannedAngleRef.current;
      let firstObservedAngle = firstObservedAngleRef.current;
      let lastObservedAngle = lastObservedAngleRef.current;
      let lastObservedAngleStep = lastObservedAngleStepRef.current;
      for (const point of batch) {
        const angle = ((point.thetaDegrees % 360) + 360) % 360;
        firstObservedAngle ??= angle;
        if (lastObservedAngle !== null) {
          const angleStep = angle >= lastObservedAngle
            ? angle - lastObservedAngle
            : angle + 360 - lastObservedAngle;
          if (angleStep > 0.01 && angleStep <= 45) {
            lastObservedAngleStep = angleStep;
          }
        }
        lastObservedAngle = angle;
        updatedMaxAngle = Math.max(updatedMaxAngle, angle);
      }

      firstObservedAngleRef.current = firstObservedAngle;
      lastObservedAngleRef.current = lastObservedAngle;
      lastObservedAngleStepRef.current = lastObservedAngleStep;
      maxScannedAngleRef.current = updatedMaxAngle;
      setMaxScannedAngle(updatedMaxAngle);

      const inferredFullTurn =
        firstObservedAngle !== null &&
        firstObservedAngle <= 0.5 &&
        lastObservedAngleStep !== null &&
        updatedMaxAngle + lastObservedAngleStep >= 360;
      if (inferredFullTurn && !scanCompletedRef.current) {
        if (scanCompletionTimeoutRef.current !== null) {
          window.clearTimeout(scanCompletionTimeoutRef.current);
        }
        scanCompletionTimeoutRef.current = window.setTimeout(() => {
          scanCompletionTimeoutRef.current = null;
          completeScanRef.current();
        }, 1500);
      }
    }

    const shouldPersist = persist || Date.now() - lastStorageWriteAtRef.current >= 1000;
    if (shouldPersist) {
      try {
        localStorage.setItem(storageKey, coordinateStateRef.current.text);
        lastStorageWriteAtRef.current = Date.now();
      } catch (error) {
        console.error(`Could not save Bluetooth scan points for project ${project.id}.`, error);
        const failedState = {
          ...coordinateStateRef.current,
          error: 'Scan points could not be saved.',
        };
        coordinateStateRef.current = failedState;
        setCoordinateState(failedState);
        setScanError('Scan points could not be saved to this browser.');
      }
    }
    setElapsedScanMs(getCurrentElapsedScanMs());
  }, [project.id, storageKey]);

  function completeScan() {
    if (scanCompletedRef.current) {
      return;
    }

    scanCompletedRef.current = true;
    maxScannedAngleRef.current = 360;
    setMaxScannedAngle(360);
    captureElapsedScanTime();
    setScanStatus('completed');
    setScanCommandPending(true);

    void stopPointStream()
      .then(() => flushIncomingPoints(true))
      .catch((error: unknown) => {
        console.error(`Could not finish the ESP32 scan for project ${project.id}.`, error);
        setScanError(error instanceof Error ? error.message : 'The ESP32 scan could not be completed.');
      })
      .finally(() => setScanCommandPending(false));
  }
  useEffect(() => {
    completeScanRef.current = completeScan;
  });

  async function startScan() {
    if (connectionState !== 'connected') {
      setScanError('Connect to the ESP32 from the Bluetooth Scanner page before starting a scan.');
      return;
    }

    setScanCommandPending(true);
    setScanError(null);
    const clearedState: CoordinateState = { text: '', points: [], error: null };
    try {
      localStorage.setItem(storageKey, '');
      lastStorageWriteAtRef.current = Date.now();
    } catch (error) {
      console.error(`Could not clear previous coordinates for project ${project.id}.`, error);
      setScanError('Previous points could not be cleared from storage.');
      setScanCommandPending(false);
      return;
    }

    updateCoordinateState(clearedState);
    pendingPointsRef.current = [];
    generatedPointCountRef.current = 0;
    setGeneratedPointCount(0);
    maxScannedAngleRef.current = 0;
    firstObservedAngleRef.current = null;
    lastObservedAngleRef.current = null;
    lastObservedAngleStepRef.current = null;
    scanCompletedRef.current = false;
    if (scanCompletionTimeoutRef.current !== null) {
      window.clearTimeout(scanCompletionTimeoutRef.current);
      scanCompletionTimeoutRef.current = null;
    }
    setMaxScannedAngle(0);
    elapsedScanMsRef.current = 0;
    setElapsedScanMs(0);
    try {
      await startPointStream(
        (points) => {
          if (!scanCompletedRef.current) {
            pendingPointsRef.current.push(...points);
          }
        },
        (message) => setScanError(message),
        () => {
          if (scanCompletionTimeoutRef.current !== null) {
            window.clearTimeout(scanCompletionTimeoutRef.current);
            scanCompletionTimeoutRef.current = null;
          }
          flushIncomingPoints(true);
          captureElapsedScanTime();
          setScanStatus('error');
          setScanError('The Bluetooth connection was lost during the scan.');
        }
      );
      activeScanStartedAtRef.current = Date.now();
      setScanStatus('scanning');
    } catch (error) {
      console.error(`Could not start the ESP32 scan for project ${project.id}.`, error);
      setScanStatus('error');
      setScanError(error instanceof Error ? error.message : 'The ESP32 scan could not be started.');
    } finally {
      setScanCommandPending(false);
    }
  }

  async function stopScan() {
    if (scanCompletionTimeoutRef.current !== null) {
      window.clearTimeout(scanCompletionTimeoutRef.current);
      scanCompletionTimeoutRef.current = null;
    }
    scanCompletedRef.current = true;
    setScanCommandPending(true);
    try {
      await stopPointStream();
    } catch (error) {
      console.error(`Could not send the stop command for project ${project.id}.`, error);
      setScanError(error instanceof Error ? error.message : 'The ESP32 scan could not be stopped.');
    }
    flushIncomingPoints(true);
    const clearedState: CoordinateState = { text: '', points: [], error: null };
    try {
      localStorage.setItem(storageKey, '');
      lastStorageWriteAtRef.current = Date.now();
    } catch (error) {
      console.error(`Could not clear coordinates for project ${project.id}.`, error);
      updateCoordinateState({ ...clearedState, error: 'Coordinates could not be cleared.' });
      setScanError('Points were cleared from the view but could not be removed from storage.');
    }
    updateCoordinateState(clearedState);
    pendingPointsRef.current = [];
    generatedPointCountRef.current = 0;
    setGeneratedPointCount(0);
    maxScannedAngleRef.current = 0;
    setMaxScannedAngle(0);
    elapsedScanMsRef.current = 0;
    setElapsedScanMs(0);
    activeScanStartedAtRef.current = null;
    setScanStatus('stopped');
    setScanCommandPending(false);
  }

  async function togglePause() {
    setScanCommandPending(true);
    try {
      if (scanStatus === 'scanning') {
        if (scanCompletionTimeoutRef.current !== null) {
          window.clearTimeout(scanCompletionTimeoutRef.current);
          scanCompletionTimeoutRef.current = null;
        }
        await pausePointStream();
        flushIncomingPoints(true);
        captureElapsedScanTime();
        setScanStatus('paused');
      } else if (scanStatus === 'paused') {
        await resumePointStream();
        activeScanStartedAtRef.current = Date.now();
        setScanStatus('scanning');
      }
    } catch (error) {
      console.error(`Could not change ESP32 scan state for project ${project.id}.`, error);
      setScanStatus('error');
      setScanError(error instanceof Error ? error.message : 'The scanner state could not be changed.');
    } finally {
      setScanCommandPending(false);
    }
  }

  function clearCoordinates() {
    void stopScan();
  }

  async function exportModel() {
    try {
      const blob = await createModelExportBlob(
        modelExportFormat,
        coordinateState.points,
        Number(scaleCalibration.scale)
      );
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const safeProjectTitle = project.title.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '');
      link.href = objectUrl;
      link.download = `${safeProjectTitle || 'project'}.${modelExportFormat}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setStlError(null);
      closeStlScaleDialog();
    } catch (error) {
      console.error(`Could not export a ${modelExportFormat.toUpperCase()} model for project ${project.id}.`, error);
      setStlError(
        error instanceof Error
          ? error.message
          : `The ${modelExportFormat.toUpperCase()} model could not be created.`
      );
    }
  }

  useEffect(() => {
    if (scanStatus !== 'scanning') {
      return;
    }

    const intervalId = window.setInterval(() => {
      flushIncomingPoints();
    }, 100);

    return () => window.clearInterval(intervalId);
  }, [flushIncomingPoints, scanStatus]);

  useEffect(() => () => {
    if (scanCompletionTimeoutRef.current !== null) {
      window.clearTimeout(scanCompletionTimeoutRef.current);
      scanCompletionTimeoutRef.current = null;
    }
    const remainingPoints = pendingPointsRef.current.splice(0);
    if (remainingPoints.length > 0) {
      const currentState = coordinateStateRef.current;
      const existingText = currentState.text.trimEnd();
      const lines = remainingPoints.map(({ radius, thetaDegrees, z }) =>
        `${radius}, ${thetaDegrees}, ${z}`
      );
      const updatedState = {
        text: `${existingText}${existingText ? '\n' : ''}${lines.join('\n')}`,
        points: [...currentState.points, ...remainingPoints],
        error: null,
      };
      coordinateStateRef.current = updatedState;
      try {
        localStorage.setItem(storageKey, updatedState.text);
      } catch (error) {
        console.error(`Could not save final scan points for project ${project.id}.`, error);
      }
    }
    void stopPointStream().catch((error: unknown) => {
      console.error(`Could not stop the ESP32 scan for project ${project.id}.`, error);
    });
  }, [project.id, storageKey, stopPointStream]);

  const scanProgress = Math.min(100, (maxScannedAngle / 360) * 100);
  const scannedDegrees = Math.round(maxScannedAngle);
  const currentElapsedMs = elapsedScanMs;
  const estimatedRemainingMs = scanProgress === 0 || currentElapsedMs === 0
    ? null
    : (currentElapsedMs / scanProgress) * (100 - scanProgress);
  const pointsPerSecond = currentElapsedMs > 0
    ? generatedPointCount / (currentElapsedMs / 1000)
    : 0;
  const scanStatusLabel = scanStatus === 'idle'
    ? connectionState === 'connected' ? `Connected: ${deviceName}` : 'Connect scanner first'
    : scanStatus === 'scanning'
      ? 'Scanning...'
      : scanStatus === 'completed'
        ? 'Scan complete'
      : scanStatus === 'error'
        ? 'Scan error'
        : `Scan ${scanStatus}`;
  const scanQualityWarning = useMemo(
    () => getScanQuality(coordinateState.points),
    [coordinateState.points]
  );

  return (
    <section className="ProjectWorkspace">
      <header className="ProjectWorkspaceHeader">
        <h1>{project.title}</h1>
        <p>{project.description}</p>
      </header>
      <div className="ProjectWorkspaceContent">
        <aside className="ProjectWorkspaceSidebar">
          <div
            className="WorkspaceTabs"
            role="tablist"
            aria-label="Workspace tools"
            onKeyDown={handleWorkspaceTabKeyDown}
          >
            <button
              ref={scanTabRef}
              id="ScanTab"
              type="button"
              role="tab"
              aria-selected={activeWorkspaceTab === 'scan'}
              aria-controls="ScanTabPanel"
              tabIndex={activeWorkspaceTab === 'scan' ? 0 : -1}
              onClick={() => setActiveWorkspaceTab('scan')}
            >
              Scan
            </button>
            <button
              ref={coordinatesTabRef}
              id="CoordinatesTab"
              type="button"
              role="tab"
              aria-selected={activeWorkspaceTab === 'coordinates'}
              aria-controls="CoordinatesTabPanel"
              tabIndex={activeWorkspaceTab === 'coordinates' ? 0 : -1}
              onClick={() => setActiveWorkspaceTab('coordinates')}
            >
              Coordinates
            </button>
          </div>
          {activeWorkspaceTab === 'scan' ? (
            <div
              className="WorkspaceTabPanel"
              id="ScanTabPanel"
              role="tabpanel"
              aria-labelledby="ScanTab"
            >
              <section className="ScannerSimulation" aria-label="Scanner simulation controls">
                <div className="ScannerControlButtons">
                  <button
                    className={
                      scanStatus === 'scanning' || scanStatus === 'paused'
                        ? 'ScannerButton ScannerButton--danger'
                        : 'ScannerButton ScannerButton--primary'
                    }
                    type="button"
                    disabled={scanCommandPending || (
                      connectionState !== 'connected' &&
                      scanStatus !== 'scanning' &&
                      scanStatus !== 'paused'
                    )}
                    onClick={() => {
                      if (scanStatus === 'scanning' || scanStatus === 'paused') {
                        void stopScan();
                      } else {
                        void startScan();
                      }
                    }}
                  >
                    {scanStatus === 'scanning' || scanStatus === 'paused' ? 'Stop' : 'Start'}
                  </button>
                  <button
                    className="ScannerButton ScannerButton--secondary"
                    type="button"
                    disabled={
                      scanCommandPending ||
                      (scanStatus !== 'scanning' && scanStatus !== 'paused')
                    }
                    onClick={() => void togglePause()}
                  >
                    {scanStatus === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    className="ScannerButton ScannerButton--danger"
                    type="button"
                    disabled={scanCommandPending}
                    onClick={() => void clearCoordinates()}
                  >
                    Clear
                  </button>
                </div>
                {scanError && <p className="CoordinateError" role="alert">{scanError}</p>}
                {connectionState !== 'connected' && (
                  <p className="ScannerConnectionPrompt">
                    Connect the ESP32 first from the <a href="/scanner">Bluetooth Scanner</a> page.
                  </p>
                )}
              </section>
              <section className="ScanProgressPanel" aria-label="Scan progress">
                <div className="ScanProgressHeading">
                  <h2>{scanStatusLabel}</h2>
                  <strong>{Math.round(scanProgress)}%</strong>
                </div>
                <div
                  className="ScanProgressTrack"
                  role="progressbar"
                  aria-label="Scan progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(scanProgress)}
                  aria-valuetext={`${scannedDegrees} degrees scanned`}
                >
                  <span style={{ width: `${scanProgress}%` }} />
                </div>
                <p className="ScanProgressAngle">{scannedDegrees}° / 360°</p>
                <div className="ScanMetrics">
                  <div className="ScanMetric">
                    <strong>{coordinateState.points.length.toLocaleString()}</strong>
                    <span>Points rendered</span>
                  </div>
                  <div className="ScanMetric">
                    <strong>{formatDuration(currentElapsedMs)}</strong>
                    <span>Elapsed time</span>
                  </div>
                  <div className="ScanMetric">
                    <strong>{Math.round(pointsPerSecond).toLocaleString()}</strong>
                    <span>Points per second</span>
                  </div>
                  <div className="ScanMetric">
                    <strong>{formatDuration(estimatedRemainingMs, true)}</strong>
                    <span>Time remaining</span>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <section
              className="CoordinateEditor WorkspaceTabPanel"
              id="CoordinatesTabPanel"
              role="tabpanel"
              aria-labelledby="CoordinatesTab"
            >
              <h2>Cylindrical coordinates</h2>
              <p className="CoordinateHint">
                Paste one point per line as r, theta, z. Valid changes plot automatically. Theta uses degrees; r must be zero or greater.
              </p>
              <textarea
                className="CoordinateInput"
                aria-label="Cylindrical coordinate points"
                spellCheck={false}
                placeholder={'r, theta, z\n1, 0, 0\n2, 90, 1'}
                value={coordinateState.text}
                disabled={scanStatus === 'scanning' || scanStatus === 'paused'}
                onChange={(event) => updateCoordinatesFromText(event.target.value)}
                onBlur={() => updateCoordinatesFromText(coordinateStateRef.current.text, true)}
              />
              {coordinateState.error && (
                <p className="CoordinateError" role="alert">{coordinateState.error}</p>
              )}
            </section>
          )}
        </aside>
        <section className="CoordinateViewer">
          <div className="CoordinateViewerHeader">
            <h2>3D view ({coordinateState.points.length.toLocaleString()} points)</h2>
            <div className="CoordinateViewerActions">
              <button
                ref={stlExportTriggerRef}
                className="StlExportTrigger"
                type="button"
                disabled={
                  coordinateState.points.length === 0 ||
                  scanStatus === 'scanning' ||
                  scanStatus === 'paused'
                }
                onClick={() => {
                  setStlError(null);
                  setIsStlScaleOpen(true);
                }}
              >
                Export model
              </button>
            </div>
          </div>
          {scalePersistenceError && (
            <p className="CoordinateError" role="alert">{scalePersistenceError}</p>
          )}
          {scanQualityWarning && (
            <p className="ScanQuality ScanQuality--warning" role="alert">
              {scanQualityWarning}
            </p>
          )}
          {isStlScaleOpen && (
            <div
              className="StlExportOverlay"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeStlScaleDialog();
                }
              }}
            >
              <form
                className="StlExportDialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="ModelExportTitle"
                aria-describedby="ModelExportHelp"
                onSubmit={async (event) => {
                  event.preventDefault();
                  await exportModel();
                }}
                onKeyDown={handleStlDialogKeyDown}
              >
                <h2 id="ModelExportTitle">Export model</h2>
                <label htmlFor="ModelExportFormat">File format</label>
                <select
                  ref={modelFormatSelectRef}
                  id="ModelExportFormat"
                  value={modelExportFormat}
                  onChange={(event) => {
                    if (isModelExportFormat(event.target.value)) {
                      setModelExportFormat(event.target.value);
                    }
                  }}
                >
                  <option value="stl">STL (.stl)</option>
                  <option value="obj">OBJ (.obj)</option>
                  <option value="ply">PLY (.ply)</option>
                  <option value="glb">GLB (.glb)</option>
                </select>
                <label htmlFor="StlScale">Scale (millimeters per coordinate unit)</label>
                <input
                  ref={stlScaleInputRef}
                  id="StlScale"
                  type="number"
                  min="0.001"
                  step="any"
                  value={scaleCalibration.scale}
                  autoFocus
                  onChange={(event) => {
                    updateScaleCalibration({
                      scale: event.target.value,
                      calibrated: true,
                    });
                    setStlError(null);
                  }}
                />
                <p id="ModelExportHelp">
                  Scale is applied to the exported model dimensions. STL, OBJ, PLY, and GLB are supported.
                </p>
                {stlError && <p className="CoordinateError" role="alert">{stlError}</p>}
                <div className="StlExportDialogActions">
                  <button type="submit">Export model</button>
                  <button
                    ref={stlDialogCancelRef}
                    type="button"
                    onClick={closeStlScaleDialog}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}
          <CoordinatePlot3D
            points={coordinateState.points}
            scale={scaleCalibration.scale}
            isScaleCalibrated={scaleCalibration.calibrated}
            measurementUnit={scaleCalibration.unit}
            showStlPreview={showStlPreview}
            isScanActive={scanStatus === 'scanning' || scanStatus === 'paused'}
            onCalibrationChange={(nextScale, unit) => {
              updateScaleCalibration({
                scale: nextScale,
                calibrated: true,
                unit,
              });
              setStlError(null);
            }}
            onToggleStlPreview={() => setShowStlPreview((showing) => !showing)}
          />
        </section>
      </div>
    </section>
  );
}
