export const AXES = {
  front: { x: 0, y: 0, z: -1.20 }, back: { x: 0, y: 0, z: 1.20 },
  left: { x: -1.32, y: 0, z: 0 }, right: { x: 1.32, y: 0, z: 0 },
};
const DIRECTIONS = ['front', 'frontRight', 'right', 'backRight', 'back', 'backLeft', 'left', 'frontLeft'];
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const elevation = point => Math.atan2(point.y, Math.hypot(point.x, point.z));
export const angle = point => Math.hypot(point.x, point.z) < 0.00001 ? 0 : Math.atan2(point.x, -point.z);
export const spherical = (radius, yaw, pitch) => ({
  x: radius * Math.cos(pitch) * Math.sin(yaw),
  y: radius * Math.sin(pitch),
  z: -radius * Math.cos(pitch) * Math.cos(yaw),
});

export function describeDirection(point) {
  if (Math.hypot(point.x, point.z) < 0.08) return point.y > 0.08 ? 'above' : point.y < -0.08 ? 'below' : 'center';
  const sector = Math.round(angle(point) * 4 / Math.PI);
  return DIRECTIONS[(sector + DIRECTIONS.length) % DIRECTIONS.length];
}
