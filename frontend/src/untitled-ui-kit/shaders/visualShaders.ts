export type ShaderPresetId =
  | "default"
  | "kaleidoscope"
  | "threshold"
  | "fisheye"
  | "gradient"
  | "kaleidoscope-ii";

export interface ShaderDefinition {
  id: ShaderPresetId;
  label: string;
  vertex: string;
  fragment: string;
}

const BASE_VERTEX = `
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  varying vec2 v_texCoord;

  void main() {
    v_texCoord = a_texCoord;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

export const VISUAL_SHADERS: Record<ShaderPresetId, ShaderDefinition> = {
  default: {
    id: "default",
    label: "Default",
    vertex: BASE_VERTEX,
    fragment: `
      precision mediump float;
      uniform sampler2D u_videoTexture;
      varying vec2 v_texCoord;

      void main() {
        vec2 invertedTexCoords = vec2(1.0 - v_texCoord.x, 1.0 - v_texCoord.y);
        gl_FragColor = texture2D(u_videoTexture, invertedTexCoords);
      }
    `,
  },
  kaleidoscope: {
    id: "kaleidoscope",
    label: "Grid / Kaleidoscope",
    vertex: `
      attribute vec2 a_position;
      attribute vec2 a_texCoord;
      varying vec2 v_texCoord;
      varying vec2 v_position;

      void main() {
        v_texCoord = a_texCoord;
        v_position = (a_position + 1.0) / 2.0;
        gl_Position = vec4(a_position, 0.0, 1.0);
      }
    `,
    fragment: `
      precision mediump float;
      uniform sampler2D u_videoTexture;
      uniform float u_mouseX;
      uniform float u_mouseY;
      varying vec2 v_texCoord;
      varying vec2 v_position;

      void main() {
        float numCols = floor(2.0 + (u_mouseX + 1.0) * 6.0);
        float numRows = floor(2.0 + (u_mouseY + 1.0) * 6.0);

        float cellWidth = 1.0 / numCols;
        float cellHeight = 1.0 / numRows;

        float colIndex = floor(v_position.x / cellWidth);
        float rowIndex = floor(v_position.y / cellHeight);

        vec2 cellCenter = vec2(
          colIndex * cellWidth + cellWidth * 0.5,
          rowIndex * cellHeight + cellHeight * 0.5
        );

        vec2 correctedCenter = vec2(1.0 - cellCenter.x, 1.0 - cellCenter.y);
        gl_FragColor = texture2D(u_videoTexture, correctedCenter);
      }
    `,
  },
  threshold: {
    id: "threshold",
    label: "Threshold (1-bit)",
    vertex: BASE_VERTEX,
    fragment: `
      precision mediump float;
      varying vec2 v_texCoord;
      uniform sampler2D u_videoTexture;
      uniform float u_mouseX;

      float luma(vec3 color) {
        return dot(color, vec3(0.299, 0.587, 0.114));
      }

      void main() {
        vec2 uv = 1.0 - v_texCoord;
        vec4 tex = texture2D(u_videoTexture, uv);
        float gray = luma(tex.rgb);

        float threshold = 0.3 + (u_mouseX + 1.0) * 0.2;
        float thresh = step(threshold, gray);
        if (u_mouseX < 0.0) {
          thresh = 1.0 - thresh;
        }

        gl_FragColor = vec4(thresh, thresh, thresh, 1.0);
      }
    `,
  },
  fisheye: {
    id: "fisheye",
    label: "Fisheye",
    vertex: BASE_VERTEX,
    fragment: `
      precision mediump float;
      uniform sampler2D u_videoTexture;
      uniform float u_mouseX;
      varying vec2 v_texCoord;

      void main() {
        float distortionPower = 1.5 + u_mouseX * 1.0;

        const float PI = 3.14159265359;
        const float aperture = 60.0;
        const float apertureHalf = 0.5 * aperture * (PI / 180.0);

        vec2 xy = 2.0 * v_texCoord - 1.0;
        const float scale = 0.11;
        xy *= scale;

        float d = min(length(xy), 0.99);
        float z = sqrt(1.0 - d * d);
        float r = atan(d, z) / apertureHalf;
        r *= 2.5;
        r = pow(r, distortionPower);

        float phi = atan(xy.y, xy.x);
        vec2 newCoords = vec2(r * cos(phi), r * sin(phi));

        float sizeCompensation = (distortionPower < 1.5)
          ? 1.0 - (1.5 - distortionPower) * 0.75
          : 1.0 + (distortionPower - 1.5) * 0.9;

        newCoords *= sizeCompensation;
        newCoords /= scale;

        vec2 fisheyeCoords = 1.0 - (newCoords + 1.0) * 0.5;

        if (
          fisheyeCoords.x >= 0.0 && fisheyeCoords.x <= 1.0 &&
          fisheyeCoords.y >= 0.0 && fisheyeCoords.y <= 1.0
        ) {
          gl_FragColor = texture2D(u_videoTexture, fisheyeCoords);
        } else {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        }
      }
    `,
  },
  gradient: {
    id: "gradient",
    label: "Gradient Mix",
    vertex: BASE_VERTEX,
    fragment: `
      precision mediump float;
      uniform sampler2D u_videoTexture;
      varying vec2 v_texCoord;

      void main() {
        vec4 texColor = texture2D(u_videoTexture, vec2(0.5, 0.5));
        vec4 bottomRightColor = texture2D(u_videoTexture, vec2(1.0, 1.0));
        gl_FragColor = mix(texColor, bottomRightColor, v_texCoord.x - v_texCoord.y);
      }
    `,
  },
  "kaleidoscope-ii": {
    id: "kaleidoscope-ii",
    label: "Bars 32x4",
    vertex: BASE_VERTEX,
    fragment: `
      precision mediump float;
      uniform sampler2D u_videoTexture;
      varying vec2 v_texCoord;

      void main() {
        const int numRows = 4;
        const int numCols = 32;
        vec2 cellSize = 1.0 / vec2(numCols, numRows);
        vec2 cellCenter = vec2(
          floor(v_texCoord.x * float(numCols)) / float(numCols) + cellSize.x / 2.0,
          floor(v_texCoord.y * float(numRows)) / float(numRows) + cellSize.y / 2.0
        );
        vec2 correctedCenter = vec2(1.0 - cellCenter.x, 1.0 - cellCenter.y);
        gl_FragColor = texture2D(u_videoTexture, correctedCenter);
      }
    `,
  },
};

export const DEFAULT_SHADER_ORDER: ShaderPresetId[] = [
  "default",
  "kaleidoscope",
  "threshold",
  "fisheye",
  "gradient",
  "kaleidoscope-ii",
];
