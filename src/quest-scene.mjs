import { DriftScene } from "./drift-core.mjs";
import { ART, PANEL, PANEL_WIDTH, PANEL_HEIGHT, BUTTONS } from "./quest-space.mjs";

function shader(gl, type, source) {
  const result = gl.createShader(type);
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
    const diagnostics = gl.getShaderInfoLog(result);
    gl.deleteShader(result);
    throw Error(diagnostics || "The scene shader failed to compile.");
  }
  return result;
}

const VERTEX = `#version 300 es
  in vec2 uv;
  uniform mat4 projection;
  uniform mat4 view;
  uniform vec3 origin;
  uniform vec3 right;
  uniform vec4 bounds;
  out vec2 texcoord;
  void main() {
    vec2 position = vec2(bounds.x + uv.x * bounds.z, bounds.y - uv.y * bounds.w);
    vec3 world = origin + right * position.x + vec3(0.0, position.y, 0.0);
    gl_Position = projection * view * vec4(world, 1.0);
    texcoord = uv;
  }`;

const FRAGMENT = `#version 300 es
  precision mediump float;
  uniform sampler2D image;
  in vec2 texcoord;
  out vec4 color;
  void main() { color = texture(image, texcoord); }`;

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function timeLabel(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function buttonLabel(button, state, still, muted, looping) {
  if (button.id === "toggle") return { ready: "Start Drift", playing: "Pause", paused: "Resume", stopped: "Start Drift", complete: "Play again" }[state];
  if (button.id === "still") return still ? "Motion" : "Still";
  if (button.id === "mute") return muted ? "Unmute" : "Mute";
  if (button.id === "loop" && looping) return "Loop on";
  return button.label;
}

class QuestScene {
  #gl;
  #layer;
  #program;
  #vao;
  #quad;
  #uniform;
  #art = createCanvas(1280, 720);
  #panel = createCanvas(PANEL_WIDTH, PANEL_HEIGHT);
  #artRenderer = new DriftScene(this.#art);
  #artTexture;
  #panelTexture;
  #artTime = -1;
  #panelSignature = "";

  constructor(gl, layer) {
    this.#gl = gl;
    this.#layer = layer;
    this.#program = gl.createProgram();
    const vertex = shader(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = shader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    gl.attachShader(this.#program, vertex);
    gl.attachShader(this.#program, fragment);
    gl.linkProgram(this.#program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(this.#program, gl.LINK_STATUS)) {
      throw Error(gl.getProgramInfoLog(this.#program) || "The scene could not initialize.");
    }
    const uniformNames = ["projection", "view", "origin", "right", "bounds"];
    this.#uniform = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(this.#program, name)]));

    this.#vao = gl.createVertexArray();
    this.#quad = gl.createBuffer();
    gl.bindVertexArray(this.#vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(this.#program, "uv");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    this.#art.width = this.#art.height = 0;
    this.#artRenderer.resize(1280, 720, 1);
    this.#artRenderer.render(0);
    this.#artTexture = this.#makeTexture(this.#art);
    this.#panelTexture = this.#makeTexture(this.#panel);
  }

  #makeTexture(canvas) {
    const gl = this.#gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    return texture;
  }

  #updateTexture(texture, canvas) {
    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }

  #paintPanel({ state, position, still, muted, looping, tip, hover, pointer }) {
    const point = pointer && [Math.round(pointer.x / 8) * 8, Math.round(pointer.y / 8) * 8];
    const signature = [state, Math.floor(position), still, muted, looping, tip, hover, point].join("|");
    if (signature === this.#panelSignature) return;
    this.#panelSignature = signature;
    const paint = this.#panel.getContext("2d");
    paint.fillStyle = "#171f34";
    paint.fillRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT);
    paint.strokeStyle = "#394768";
    paint.lineWidth = 4;
    paint.strokeRect(2, 2, PANEL_WIDTH - 4, PANEL_HEIGHT - 4);
    paint.textBaseline = "middle";
    paint.font = "600 35px system-ui, sans-serif";
    paint.fillStyle = "#e1e5f7";
    paint.fillText(tip || "Drift", 34, 41, 930);
    paint.textAlign = "right";
    paint.fillStyle = "#acbad2";
    paint.font = "500 32px system-ui, sans-serif";
    paint.fillText(`${timeLabel(position)} / 3:00`, PANEL_WIDTH - 35, 41);
    paint.textAlign = "left";
    for (const button of BUTTONS) {
      const { id, x, y, w, h } = button;
      const primary = id === "toggle";
      const enabled = id !== "stop" || state === "playing" || state === "paused";
      const selected = (id === "still" && still) || (id === "mute" && muted) || (id === "loop" && looping);
      paint.beginPath();
      paint.roundRect(x, y, w, h, 16);
      paint.fillStyle = primary ? "#c5c4ef" : selected ? "#3e4c6d" : "#242f48";
      paint.fill();
      paint.strokeStyle = hover === id && enabled ? "#aed5d9" : "#657393";
      paint.lineWidth = hover === id && enabled ? 4 : 2;
      paint.stroke();
      paint.textAlign = "center";
      paint.font = "600 37px system-ui, sans-serif";
      paint.fillStyle = primary ? "#192039" : enabled ? "#e1e5f7" : "#a0aac0";
      paint.fillText(buttonLabel(button, state, still, muted, looping), x + w / 2, y + h / 2, w - 26);
    }
    paint.textAlign = "left";
    paint.fillStyle = "#a5b2cb";
    paint.font = "500 29px system-ui, sans-serif";
    paint.fillText("Aim + trigger to select     A / X  Pause or resume     B / Y  Stop", 34, 215);
    if (point) {
      paint.beginPath();
      paint.arc(point[0], point[1], 7, 0, Math.PI * 2);
      paint.fillStyle = "#c4e8e8";
      paint.fill();
      paint.strokeStyle = "#18253b";
      paint.lineWidth = 2;
      paint.stroke();
    }
    this.#updateTexture(this.#panelTexture, this.#panel);
  }

  render(pose, anchor, position, panel) {
    const gl = this.#gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#layer.framebuffer);
    gl.clearColor(0.046, 0.067, 0.128, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!pose || !anchor) return;

    // Move the artwork at up to 30 fps. The seated compositor and control plane render every XR frame.
    if (this.#artTime < 0 || (position === 0 && this.#artTime !== 0) || Math.abs(position - this.#artTime) >= 1 / 30) {
      this.#artRenderer.render(position, 0.5);
      this.#updateTexture(this.#artTexture, this.#art);
      this.#artTime = position;
    }
    this.#paintPanel(panel);
    gl.useProgram(this.#program);
    gl.bindVertexArray(this.#vao);
    gl.uniform3fv(this.#uniform.origin, anchor.center);
    gl.uniform3fv(this.#uniform.right, anchor.right);
    for (const view of pose.views) {
      const viewport = this.#layer.getViewport(view);
      if (!viewport) continue;
      gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
      gl.uniformMatrix4fv(this.#uniform.projection, false, view.projectionMatrix);
      gl.uniformMatrix4fv(this.#uniform.view, false, view.transform.inverse.matrix);
      this.#draw(this.#artTexture, ART);
      this.#draw(this.#panelTexture, PANEL);
    }
  }

  #draw(texture, bounds) {
    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform4f(this.#uniform.bounds, bounds.left, bounds.top, bounds.width, bounds.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const gl = this.#gl;
    gl.deleteTexture(this.#artTexture);
    gl.deleteTexture(this.#panelTexture);
    gl.deleteBuffer(this.#quad);
    gl.deleteVertexArray(this.#vao);
    gl.deleteProgram(this.#program);
  }
}

export { QuestScene };
