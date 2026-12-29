import { useEffect, useRef, useState } from 'react'
import { parseCoordinates, type CylindricalPoint } from './coordinateUtils'

type PointCloudPreviewProps = {
  projectId: string;
  projectTitle: string;
  onPointsCountChange: (projectId: string, count: number) => void;
};

const MAX_PREVIEW_POINTS = 1400;
const PROJECT_HUES = [205, 186, 224, 262, 338, 28, 148, 198];

function getProjectHue(projectId: string): number {
  let hash = 0;
  for (const character of projectId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return PROJECT_HUES[hash % PROJECT_HUES.length];
}

function readProjectPoints(projectId: string): CylindricalPoint[] {
  const savedText = localStorage.getItem(`scanner-project-coordinate-text-${projectId}`);
  return savedText === null ? [] : parseCoordinates(savedText).points;
}

export default function PointCloudPreview({
  projectId,
  projectTitle,
  onPointsCountChange,
}: PointCloudPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [points] = useState(() => readProjectPoints(projectId));
  const projectHue = getProjectHue(projectId);

  useEffect(() => {
    onPointsCountChange(projectId, points.length);
  }, [onPointsCountChange, points.length, projectId]);

  useEffect(() => {
    if (points.length === 0) {
      return;
    }

    const canvasElement = canvasRef.current;
    if (!canvasElement) {
      return;
    }

    const context = canvasElement.getContext('2d');
    if (!context) {
      console.error(`Could not render the point-cloud preview for project ${projectId}.`);
      return;
    }
    const canvas = canvasElement;
    const drawingContext = context;

    function drawPreview() {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) {
        return;
      }

      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * pixelRatio);
      canvas.height = Math.floor(height * pixelRatio);
      drawingContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      drawingContext.clearRect(0, 0, width, height);

      let maxRadius = 0;
      let minHeight = Infinity;
      let maxHeight = -Infinity;
      for (const point of points) {
        maxRadius = Math.max(maxRadius, point.radius);
        minHeight = Math.min(minHeight, point.z);
        maxHeight = Math.max(maxHeight, point.z);
      }

      maxRadius = Math.max(maxRadius, 0.01);
      const heightSpan = Math.max(maxHeight - minHeight, maxRadius * 0.2);
      const scale = Math.min(
        (width - 48) / (maxRadius * 2),
        (height - 44) / (heightSpan * 0.816 + maxRadius * 1.155)
      );
      const centerX = width / 2;
      const centerY = height * 0.5;
      const middleHeight = (minHeight + maxHeight) / 2;
      const project = (x: number, y: number, z: number) => ({
        x: centerX + (x - z) * 0.707 * scale,
        y: centerY + ((x + z) * 0.408 - (y - middleHeight) * 0.816) * scale,
      });

      const floor = project(0, minHeight, 0);
      drawingContext.beginPath();
      drawingContext.ellipse(
        floor.x,
        floor.y + 3,
        maxRadius * scale * 1.05,
        maxRadius * scale * 0.61,
        0,
        0,
        Math.PI * 2
      );
      drawingContext.fillStyle = `hsla(${projectHue}, 45%, 70%, 0.08)`;
      drawingContext.fill();
      drawingContext.strokeStyle = `hsla(${projectHue}, 45%, 55%, 0.2)`;
      drawingContext.lineWidth = 1;
      drawingContext.stroke();

      const stride = Math.max(1, Math.ceil(points.length / MAX_PREVIEW_POINTS));
      const visiblePoints: Array<{ x: number; y: number; depth: number; height: number }> = [];
      for (let index = 0; index < points.length; index += stride) {
        const point = points[index];
        const thetaRadians = (point.thetaDegrees * Math.PI) / 180;
        const x = point.radius * Math.cos(thetaRadians);
        const z = point.radius * Math.sin(thetaRadians);
        visiblePoints.push({
          ...project(x, point.z, z),
          depth: x + z,
          height: maxHeight === minHeight ? 0.5 : (point.z - minHeight) / (maxHeight - minHeight),
        });
      }
      visiblePoints.sort((first, second) => first.depth - second.depth);

      const pointSize = Math.max(1.8, Math.min(3, width / 100));
      for (const point of visiblePoints) {
        drawingContext.beginPath();
        drawingContext.arc(point.x, point.y, pointSize, 0, Math.PI * 2);
        drawingContext.fillStyle =
          `hsla(${projectHue + point.height * 34}, 76%, ${43 + point.height * 14}%, 0.82)`;
        drawingContext.fill();
      }

    }

    drawPreview();
    const resizeObserver = new ResizeObserver(drawPreview);
    resizeObserver.observe(canvas);
    return () => resizeObserver.disconnect();
  }, [points, projectHue, projectId]);

  if (points.length === 0) {
    return null;
  }

  return (
    <div className="CardPointPreview">
      <canvas
        ref={canvasRef}
        className="PointCloudPreviewCanvas"
        aria-label={`${projectTitle} point-cloud preview`}
      />
    </div>
  );
}
