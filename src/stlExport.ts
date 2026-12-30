import * as THREE from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import type { CylindricalPoint } from './coordinateUtils'

type ScanSlice = {
  thetaDegrees: number;
  points: CylindricalPoint[];
};

const MAX_ANGLE_SLICES = 1024;
const MAX_HEIGHT_SAMPLES = 256;

function interpolateRadius(points: CylindricalPoint[], targetZ: number): number {
  let low = 0;
  let high = points.length - 1;

  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].z <= targetZ) {
      low = middle;
    } else {
      high = middle;
    }
  }

  const lower = points[low];
  const upper = points[high];
  const zSpan = upper.z - lower.z;
  if (zSpan === 0) {
    return (lower.radius + upper.radius) / 2;
  }

  const position = (targetZ - lower.z) / zSpan;
  return lower.radius + (upper.radius - lower.radius) * position;
}

export function createPrintableGeometry(points: CylindricalPoint[], scale: number): THREE.BufferGeometry {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('Scale must be a positive number of millimeters per coordinate unit.');
  }
  if (points.length < 9) {
    throw new Error('At least nine points are needed to create an STL mesh.');
  }

  const slicesByAngle = new Map<number, CylindricalPoint[]>();
  for (const point of points) {
    const normalizedAngle = ((point.thetaDegrees % 360) + 360) % 360;
    const roundedAngle = Math.round(normalizedAngle * 10) / 10;
    const angle = roundedAngle >= 360 ? 0 : roundedAngle;
    const slice = slicesByAngle.get(angle);
    if (slice) {
      slice.push(point);
    } else {
      slicesByAngle.set(angle, [point]);
    }
  }

  let slices: ScanSlice[] = Array.from(slicesByAngle, ([thetaDegrees, slicePoints]) => ({
    thetaDegrees,
    points: slicePoints.sort((first, second) => first.z - second.z),
  })).filter(({ points: slicePoints }) => slicePoints.length >= 2);
  slices.sort((first, second) => first.thetaDegrees - second.thetaDegrees);

  if (slices.length < 3) {
    throw new Error('A closed STL needs at least three vertical scan lines around the object.');
  }

  const angularGaps = slices.map((slice, index) => {
    const nextAngle = slices[(index + 1) % slices.length].thetaDegrees;
    return (nextAngle - slice.thetaDegrees + 360) % 360;
  }).sort((first, second) => first - second);
  const medianGap = angularGaps[Math.floor(angularGaps.length / 2)];
  if (angularGaps[angularGaps.length - 1] > medianGap * 2.5) {
    throw new Error('The scan must cover a full turntable rotation with reasonably even angle spacing.');
  }

  if (slices.length > MAX_ANGLE_SLICES) {
    const sourceSlices = slices;
    slices = Array.from({ length: MAX_ANGLE_SLICES }, (_, index) =>
      sourceSlices[Math.floor((index * sourceSlices.length) / MAX_ANGLE_SLICES)]
    );
  }

  let zMin = -Infinity;
  let zMax = Infinity;
  let minimumSliceSize = Infinity;
  for (const slice of slices) {
    zMin = Math.max(zMin, slice.points[0].z);
    zMax = Math.min(zMax, slice.points[slice.points.length - 1].z);
    minimumSliceSize = Math.min(minimumSliceSize, slice.points.length);
  }
  if (zMax <= zMin) {
    throw new Error('Scan lines must share a vertical range to form a closed mesh.');
  }

  const heightSamples = Math.min(MAX_HEIGHT_SAMPLES, minimumSliceSize);
  if (heightSamples < 2) {
    throw new Error('Each vertical scan line needs at least two points.');
  }

  const positions: number[] = [];
  for (const slice of slices) {
    for (let heightIndex = 0; heightIndex < heightSamples; heightIndex += 1) {
      const z = zMin + ((zMax - zMin) * heightIndex) / (heightSamples - 1);
      const radius = interpolateRadius(slice.points, z);
      const thetaRadians = (slice.thetaDegrees * Math.PI) / 180;
      positions.push(
        radius * Math.cos(thetaRadians) * scale,
        z * scale,
        radius * Math.sin(thetaRadians) * scale
      );
    }
  }

  const bottomCenterIndex = positions.length / 3;
  positions.push(0, zMin * scale, 0);
  const topCenterIndex = positions.length / 3;
  positions.push(0, zMax * scale, 0);

  const indices: number[] = [];
  for (let angleIndex = 0; angleIndex < slices.length; angleIndex += 1) {
    const nextAngleIndex = (angleIndex + 1) % slices.length;
    for (let heightIndex = 0; heightIndex < heightSamples - 1; heightIndex += 1) {
      const lower = angleIndex * heightSamples + heightIndex;
      const nextLower = nextAngleIndex * heightSamples + heightIndex;
      const upper = lower + 1;
      const nextUpper = nextLower + 1;
      indices.push(lower, nextUpper, nextLower, lower, upper, nextUpper);
    }

    const bottomRing = angleIndex * heightSamples;
    const nextBottomRing = nextAngleIndex * heightSamples;
    const topRing = angleIndex * heightSamples + heightSamples - 1;
    const nextTopRing = nextAngleIndex * heightSamples + heightSamples - 1;
    indices.push(bottomCenterIndex, bottomRing, nextBottomRing);
    indices.push(topCenterIndex, nextTopRing, topRing);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createPrintableStl(points: CylindricalPoint[], scale: number): Blob {
  const geometry = createPrintableGeometry(points, scale);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);

  try {
    const stlData = new STLExporter().parse(mesh, { binary: true });
    return new Blob([stlData], { type: 'model/stl' });
  } finally {
    geometry.dispose();
    mesh.material.dispose();
  }
}
