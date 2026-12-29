export type CylindricalPoint = {
  radius: number;
  thetaDegrees: number;
  z: number;
};

export type CoordinateParseResult = {
  points: CylindricalPoint[];
  error: string | null;
};

export function parseCoordinates(text: string): CoordinateParseResult {
  const points: CylindricalPoint[] = [];
  const lines = text.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line === '') {
      continue;
    }

    const values = line.split(/[,\s;]+/);
    if (
      points.length === 0 &&
      values.length === 3 &&
      ['r', 'radius'].includes(values[0].toLowerCase()) &&
      ['theta', 'θ', 'angle'].includes(values[1].toLowerCase()) &&
      ['z', 'height'].includes(values[2].toLowerCase())
    ) {
      continue;
    }

    if (values.length !== 3) {
      return {
        points: [],
        error: `Line ${index + 1} must contain exactly three values: r, theta, z.`,
      };
    }

    const [radius, thetaDegrees, z] = values.map(Number);
    if (![radius, thetaDegrees, z].every(Number.isFinite) || radius < 0) {
      return {
        points: [],
        error: `Line ${index + 1} must contain valid numbers, and r cannot be negative.`,
      };
    }

    points.push({ radius, thetaDegrees, z });
  }

  return { points, error: null };
}
