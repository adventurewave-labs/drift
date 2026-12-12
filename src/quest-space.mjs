const ART = Object.freeze({ left: -1.06, top: 0.67, width: 2.12, height: 1.1925 });
const PANEL = Object.freeze({ left: -1.06, top: -0.57, width: 2.12, height: 0.4452 });
const PANEL_WIDTH = 1200;
const PANEL_HEIGHT = 252;
const BUTTONS = Object.freeze([
  { id: "toggle", x: 34, y: 79, w: 249, h: 90, label: "Start Drift" },
  { id: "stop", x: 297, y: 79, w: 153, h: 90, label: "Stop" },
  { id: "still", x: 464, y: 79, w: 160, h: 90, label: "Still" },
  { id: "mute", x: 638, y: 79, w: 160, h: 90, label: "Mute" },
  { id: "loop", x: 812, y: 79, w: 183, h: 90, label: "Loop off" },
  { id: "exit", x: 1009, y: 79, w: 157, h: 90, label: "Exit VR" },
]);

function seatedAnchor(matrix, distance = 1.96) {
  const headingLength = Math.hypot(matrix[8], matrix[10]);
  // Wait for a useful heading rather than positioning the scene while the viewer looks straight up.
  if (headingLength < 0.3) return null;
  const normal = [matrix[8] / headingLength, 0, matrix[10] / headingLength];
  return {
    center: [matrix[12] - normal[0] * distance, matrix[13], matrix[14] - normal[2] * distance],
    right: [normal[2], 0, -normal[0]],
    normal,
  };
}

function panelPoint(matrix, anchor) {
  const { center, right, normal } = anchor;
  const dx = matrix[12] - center[0];
  const dy = matrix[13] - center[1];
  const dz = matrix[14] - center[2];
  const direction = [-matrix[8], -matrix[9], -matrix[10]];
  const approach = direction[0] * normal[0] + direction[2] * normal[2];
  if (approach >= -0.001) return null;
  const distance = -(dx * normal[0] + dz * normal[2]) / approach;
  if (distance <= 0) return null;
  const x = ((dx + direction[0] * distance) * right[0] +
    (dz + direction[2] * distance) * right[2] - PANEL.left) / PANEL.width;
  const y = (PANEL.top - (dy + direction[1] * distance)) / PANEL.height;
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
  return { x: x * PANEL_WIDTH, y: y * PANEL_HEIGHT };
}

function panelAction(point) {
  return point && BUTTONS.find(({ x, y, w, h }) =>
    point.x >= x && point.x < x + w && point.y >= y && point.y < y + h
  )?.id;
}

export { ART, PANEL, PANEL_WIDTH, PANEL_HEIGHT, BUTTONS, seatedAnchor, panelPoint, panelAction };
