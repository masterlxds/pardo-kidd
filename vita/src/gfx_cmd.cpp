/**
 * Backend gráfico nativo do PS Vita (vitaGL + NanoVG + decodificador de command buffer).
 * Implementa `vita/src/gfx.h` consumindo o protocolo binário `vita/src/gfx_protocol.h`.
 */

#include "gfx.h"
#include "gfx_atlas.h"
#include "gfx_protocol.h"
#include "vita_paths.h"

#include <psp2/kernel/processmgr.h>
#include <vitaGL.h>
#define NANOVG_GLES2_IMPLEMENTATION
#include "nanovg.h"
#include "nanovg_gl.h"
#include "nanovg_gl_utils.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>

/** Limpeza interna implementada em `gfx_atlas.cpp` (sem alterar `gfx_atlas.h`). */
extern void gfx_atlas_shutdown();

namespace {

constexpr float kPi = 3.14159265358979323846f;
constexpr float kTau = 6.28318530717958647692f;
constexpr float kHalfPi = 1.57079632679489661923f;
constexpr uint32_t kMaxBatchQuads = 2048;

// ── Estruturas de estado gráfico por superfície ───────────────────────────────

struct Matrix2D {
  float m[6];  // [a, b, c, d, e, f] -> x' = a*x + c*y + e, y' = b*x + d*y + f
};

static inline Matrix2D identityMatrix() {
  return Matrix2D{{1.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f}};
}

static inline void transformPoint(const Matrix2D& xf, float x, float y, float* ox, float* oy) {
  *ox = xf.m[0] * x + xf.m[2] * y + xf.m[4];
  *oy = xf.m[1] * x + xf.m[3] * y + xf.m[5];
}

static inline void mulMatrix(Matrix2D* dst, float a, float b, float c, float d, float e, float f) {
  const float m0 = dst->m[0];
  const float m1 = dst->m[1];
  const float m2 = dst->m[2];
  const float m3 = dst->m[3];
  dst->m[0] = m0 * a + m2 * b;
  dst->m[1] = m1 * a + m3 * b;
  dst->m[2] = m0 * c + m2 * d;
  dst->m[3] = m1 * c + m3 * d;
  dst->m[4] = m0 * e + m2 * f + dst->m[4];
  dst->m[5] = m1 * e + m3 * f + dst->m[5];
}

enum PaintType {
  PAINT_COLOR = 0,
  PAINT_LINEAR_GRAD = 1,
  PAINT_RADIAL_GRAD = 2
};

struct LinearGradData {
  float x0 = 0.0f, y0 = 0.0f, x1 = 0.0f, y1 = 0.0f;
  uint32_t c0 = 0, c1 = 0;
};

struct RadialGradData {
  float x0 = 0.0f, y0 = 0.0f, r0 = 0.0f;
  float x1 = 0.0f, y1 = 0.0f, r1 = 0.0f;
  uint32_t c0 = 0, c1 = 0;
};

enum PathCmdType {
  PATH_MOVE_TO = 0,
  PATH_LINE_TO = 1,
  PATH_BEZIER_TO = 2,
  PATH_CLOSE = 3
};

struct PathCmd {
  PathCmdType type;
  float x1, y1, x2, y2, x3, y3;
};

struct SavedState {
  Matrix2D xform;
  float globalAlpha;
  PaintType fillType;
  uint32_t fillColor;
  LinearGradData linearGrad;
  RadialGradData radialGrad;
  uint32_t strokeColor;
  float lineWidth;
  GfxComposite composite;
  bool hasClip;
  float clipX, clipY, clipW, clipH;
};

struct SurfaceState {
  Matrix2D xform = identityMatrix();
  float globalAlpha = 1.0f;
  PaintType fillType = PAINT_COLOR;
  uint32_t fillColor = 0xff000000u;
  LinearGradData linearGrad{};
  RadialGradData radialGrad{};
  uint32_t strokeColor = 0xff000000u;
  float lineWidth = 1.0f;
  GfxComposite composite = GFX_COMP_SOURCE_OVER;
  bool hasClip = false;
  float clipX = 0.0f, clipY = 0.0f, clipW = 0.0f, clipH = 0.0f;
  std::vector<SavedState> stack;
  std::vector<PathCmd> path;
  bool hasSubpath = false;
  float subStartX = 0.0f, subStartY = 0.0f;
  float curX = 0.0f, curY = 0.0f;
};

struct BatchVertex {
  float x, y;
  float u, v;
  uint8_t r, g, b, a;
};

// ── Estado global do backend gráfico ──────────────────────────────────────────

bool g_initialized = false;
NVGcontext* g_vg = nullptr;
bool g_nvgActive = false;

GLuint g_prog = 0;
GLuint g_vertShader = 0;
GLuint g_fragShader = 0;
GLint g_locViewSize = -1;
GLint g_locTex = -1;
GLint g_locPremul = -1;
GLuint g_vbo = 0;
GLuint g_ibo = 0;
GLuint g_whiteTex = 0;
GLuint g_putTex = 0;

std::vector<BatchVertex> g_batchVerts;
uint32_t g_batchQuadCount = 0;
GLuint g_batchTex = 0;
bool g_batchPremul = false;
GfxComposite g_batchComp = GFX_COMP_SOURCE_OVER;
bool g_batchScissorOn = false;
GLint g_batchScissor[4] = {0, 0, 0, 0};

std::vector<SurfaceState> g_surfaces;
int g_currentSurface = GFX_MAIN_SURFACE_ID;
std::vector<uint8_t> g_putScratch;

uint64_t g_frameFlushUs = 0;
uint32_t g_frameNvgPasses = 0;
uint32_t g_frameBatchFlushes = 0;

// ── Fonte bitmap 5×7 ASCII (colunas empacotadas, bit 0 = topo, bit 6 = base) ─

const uint8_t kFont5x7[95][5] = {
  {0x00, 0x00, 0x00, 0x00, 0x00},  // ' ' (32)
  {0x00, 0x00, 0x5f, 0x00, 0x00},  // '!'
  {0x00, 0x07, 0x00, 0x07, 0x00},  // '"'
  {0x14, 0x7f, 0x14, 0x7f, 0x14},  // '#'
  {0x24, 0x2a, 0x7f, 0x2a, 0x12},  // '$'
  {0x23, 0x13, 0x08, 0x64, 0x62},  // '%'
  {0x36, 0x49, 0x55, 0x22, 0x50},  // '&'
  {0x00, 0x05, 0x03, 0x00, 0x00},  // '\''
  {0x00, 0x1c, 0x22, 0x41, 0x00},  // '('
  {0x00, 0x41, 0x22, 0x1c, 0x00},  // ')'
  {0x14, 0x08, 0x3e, 0x08, 0x14},  // '*'
  {0x08, 0x08, 0x3e, 0x08, 0x08},  // '+'
  {0x00, 0x50, 0x30, 0x00, 0x00},  // ','
  {0x08, 0x08, 0x08, 0x08, 0x08},  // '-'
  {0x00, 0x60, 0x60, 0x00, 0x00},  // '.'
  {0x20, 0x10, 0x08, 0x04, 0x02},  // '/'
  {0x3e, 0x51, 0x49, 0x45, 0x3e},  // '0'
  {0x00, 0x42, 0x7f, 0x40, 0x00},  // '1'
  {0x42, 0x61, 0x51, 0x49, 0x46},  // '2'
  {0x21, 0x41, 0x45, 0x4b, 0x31},  // '3'
  {0x18, 0x14, 0x12, 0x7f, 0x10},  // '4'
  {0x27, 0x45, 0x45, 0x45, 0x39},  // '5'
  {0x3c, 0x4a, 0x49, 0x49, 0x30},  // '6'
  {0x01, 0x71, 0x09, 0x05, 0x03},  // '7'
  {0x36, 0x49, 0x49, 0x49, 0x36},  // '8'
  {0x06, 0x49, 0x49, 0x29, 0x1e},  // '9'
  {0x00, 0x36, 0x36, 0x00, 0x00},  // ':'
  {0x00, 0x56, 0x36, 0x00, 0x00},  // ';'
  {0x08, 0x14, 0x22, 0x41, 0x00},  // '<'
  {0x14, 0x14, 0x14, 0x14, 0x14},  // '='
  {0x00, 0x41, 0x22, 0x14, 0x08},  // '>'
  {0x02, 0x01, 0x51, 0x09, 0x06},  // '?'
  {0x32, 0x49, 0x79, 0x41, 0x3e},  // '@'
  {0x7e, 0x11, 0x11, 0x11, 0x7e},  // 'A'
  {0x7f, 0x49, 0x49, 0x49, 0x36},  // 'B'
  {0x3e, 0x41, 0x41, 0x41, 0x22},  // 'C'
  {0x7f, 0x41, 0x41, 0x22, 0x1c},  // 'D'
  {0x7f, 0x49, 0x49, 0x49, 0x41},  // 'E'
  {0x7f, 0x09, 0x09, 0x09, 0x01},  // 'F'
  {0x3e, 0x41, 0x49, 0x49, 0x7a},  // 'G'
  {0x7f, 0x08, 0x08, 0x08, 0x7f},  // 'H'
  {0x00, 0x41, 0x7f, 0x41, 0x00},  // 'I'
  {0x20, 0x40, 0x41, 0x3f, 0x01},  // 'J'
  {0x7f, 0x08, 0x14, 0x22, 0x41},  // 'K'
  {0x7f, 0x40, 0x40, 0x40, 0x40},  // 'L'
  {0x7f, 0x02, 0x0c, 0x02, 0x7f},  // 'M'
  {0x7f, 0x04, 0x08, 0x10, 0x7f},  // 'N'
  {0x3e, 0x41, 0x41, 0x41, 0x3e},  // 'O'
  {0x7f, 0x09, 0x09, 0x09, 0x06},  // 'P'
  {0x3e, 0x41, 0x51, 0x21, 0x5e},  // 'Q'
  {0x7f, 0x09, 0x19, 0x29, 0x46},  // 'R'
  {0x46, 0x49, 0x49, 0x49, 0x31},  // 'S'
  {0x01, 0x01, 0x7f, 0x01, 0x01},  // 'T'
  {0x3f, 0x40, 0x40, 0x40, 0x3f},  // 'U'
  {0x1f, 0x20, 0x40, 0x20, 0x1f},  // 'V'
  {0x3f, 0x40, 0x38, 0x40, 0x3f},  // 'W'
  {0x63, 0x14, 0x08, 0x14, 0x63},  // 'X'
  {0x07, 0x08, 0x70, 0x08, 0x07},  // 'Y'
  {0x61, 0x51, 0x49, 0x45, 0x43},  // 'Z'
  {0x00, 0x7f, 0x41, 0x41, 0x00},  // '['
  {0x02, 0x04, 0x08, 0x10, 0x20},  // '\'
  {0x00, 0x41, 0x41, 0x7f, 0x00},  // ']'
  {0x04, 0x02, 0x01, 0x02, 0x04},  // '^'
  {0x40, 0x40, 0x40, 0x40, 0x40},  // '_'
  {0x00, 0x01, 0x02, 0x04, 0x00},  // '`'
  {0x20, 0x54, 0x54, 0x54, 0x78},  // 'a'
  {0x7f, 0x48, 0x44, 0x44, 0x38},  // 'b'
  {0x38, 0x44, 0x44, 0x44, 0x20},  // 'c'
  {0x38, 0x44, 0x44, 0x48, 0x7f},  // 'd'
  {0x38, 0x54, 0x54, 0x54, 0x18},  // 'e'
  {0x08, 0x7e, 0x09, 0x01, 0x02},  // 'f'
  {0x0c, 0x52, 0x52, 0x52, 0x3e},  // 'g'
  {0x7f, 0x08, 0x04, 0x04, 0x78},  // 'h'
  {0x00, 0x44, 0x7d, 0x40, 0x00},  // 'i'
  {0x20, 0x40, 0x44, 0x3d, 0x00},  // 'j'
  {0x7f, 0x10, 0x28, 0x44, 0x00},  // 'k'
  {0x00, 0x41, 0x7f, 0x40, 0x00},  // 'l'
  {0x7c, 0x04, 0x18, 0x04, 0x78},  // 'm'
  {0x7c, 0x08, 0x04, 0x04, 0x78},  // 'n'
  {0x38, 0x44, 0x44, 0x44, 0x38},  // 'o'
  {0x7c, 0x14, 0x14, 0x14, 0x08},  // 'p'
  {0x08, 0x14, 0x14, 0x18, 0x7c},  // 'q'
  {0x7c, 0x08, 0x04, 0x04, 0x08},  // 'r'
  {0x48, 0x54, 0x54, 0x54, 0x20},  // 's'
  {0x04, 0x3f, 0x44, 0x40, 0x20},  // 't'
  {0x3c, 0x40, 0x40, 0x20, 0x7c},  // 'u'
  {0x1c, 0x20, 0x40, 0x20, 0x1c},  // 'v'
  {0x3c, 0x40, 0x30, 0x40, 0x3c},  // 'w'
  {0x44, 0x28, 0x10, 0x28, 0x44},  // 'x'
  {0x0c, 0x50, 0x50, 0x50, 0x3c},  // 'y'
  {0x44, 0x64, 0x54, 0x4c, 0x44},  // 'z'
  {0x00, 0x08, 0x36, 0x41, 0x00},  // '{'
  {0x00, 0x00, 0x7f, 0x00, 0x00},  // '|'
  {0x00, 0x41, 0x36, 0x08, 0x00},  // '}'
  {0x10, 0x08, 0x08, 0x10, 0x08},  // '~' (126)
};

// ── Auxiliares de estado e shaders ────────────────────────────────────────────

SurfaceState& ensureSurfaceState(int id) {
  if (id < 0) id = 0;
  if ((size_t)id >= g_surfaces.size()) {
    g_surfaces.resize((size_t)id + 1);
  }
  return g_surfaces[(size_t)id];
}

static inline NVGcolor u32ToNvgColor(uint32_t c) {
  return nvgRGBA(gfx_rgba_r(c), gfx_rgba_g(c), gfx_rgba_b(c), gfx_rgba_a(c));
}

static inline uint8_t mulByteAlpha(uint8_t a, float globalAlpha) {
  int v = (int)std::lroundf((float)a * globalAlpha);
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (uint8_t)v;
}

GLuint compileShader(GLenum type, const char* src) {
  GLuint sh = glCreateShader(type);
  if (sh == 0) return 0;
  glShaderSource(sh, 1, &src, nullptr);
  glCompileShader(sh);
  GLint ok = GL_FALSE;
  glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
  if (ok != GL_TRUE) {
    GLchar log[512];
    GLsizei len = 0;
    glGetShaderInfoLog(sh, (GLsizei)sizeof(log) - 1, &len, log);
    log[len] = '\0';
    std::fprintf(stderr, "[gfx_cmd] erro ao compilar shader: %s\n", log);
    vita_boot_log("shader_compile_error:");
    vita_boot_log(log);
    glDeleteShader(sh);
    return 0;
  }
  return sh;
}

bool createBatchPipeline() {
  static const char* kVertSrc =
      "#version 100\n"
      "uniform vec2 u_viewSize;\n"
      "attribute vec2 a_pos;\n"
      "attribute vec2 a_uv;\n"
      "attribute vec4 a_color;\n"
      "varying vec2 v_uv;\n"
      "varying vec4 v_color;\n"
      "void main(void) {\n"
      "  v_uv = a_uv;\n"
      "  v_color = a_color;\n"
      "  gl_Position = vec4(2.0 * a_pos.x / u_viewSize.x - 1.0,\n"
      "                     1.0 - 2.0 * a_pos.y / u_viewSize.y, 0.0, 1.0);\n"
      "}\n";

  static const char* kFragSrc =
      "#version 100\n"
      "#ifdef GL_ES\n"
      "precision highp float;\n"
      "#endif\n"
      "uniform sampler2D u_tex;\n"
      "uniform float u_premul;\n"
      "varying vec2 v_uv;\n"
      "varying vec4 v_color;\n"
      "void main(void) {\n"
      "  vec4 texel = texture2D(u_tex, v_uv);\n"
      "  vec4 c;\n"
      "  if (u_premul > 0.5) {\n"
      "    c = texel * v_color.a;\n"
      "  } else {\n"
      "    c = texel * v_color;\n"
      "    c.rgb *= c.a;\n"
      "  }\n"
      "  gl_FragColor = c;\n"
      "}\n";

  g_vertShader = compileShader(GL_VERTEX_SHADER, kVertSrc);
  g_fragShader = compileShader(GL_FRAGMENT_SHADER, kFragSrc);
  if (g_vertShader == 0 || g_fragShader == 0) return false;

  g_prog = glCreateProgram();
  if (g_prog == 0) return false;
  glAttachShader(g_prog, g_vertShader);
  glAttachShader(g_prog, g_fragShader);
  glBindAttribLocation(g_prog, 0, "a_pos");
  glBindAttribLocation(g_prog, 1, "a_uv");
  glBindAttribLocation(g_prog, 2, "a_color");
  glLinkProgram(g_prog);

  GLint linked = GL_FALSE;
  glGetProgramiv(g_prog, GL_LINK_STATUS, &linked);
  if (linked != GL_TRUE) {
    GLchar log[512];
    GLsizei len = 0;
    glGetProgramInfoLog(g_prog, (GLsizei)sizeof(log) - 1, &len, log);
    log[len] = '\0';
    std::fprintf(stderr, "[gfx_cmd] erro ao linkar programa de lote: %s\n", log);
    return false;
  }

  g_locViewSize = glGetUniformLocation(g_prog, "u_viewSize");
  g_locTex = glGetUniformLocation(g_prog, "u_tex");
  g_locPremul = glGetUniformLocation(g_prog, "u_premul");

  // Textura branca 1x1 usada em OP_FILL_RECT sólido, OP_CLEAR_RECT e texto debug
  const uint8_t whitePx[4] = {255, 255, 255, 255};
  glGenTextures(1, &g_whiteTex);
  glBindTexture(GL_TEXTURE_2D, g_whiteTex);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, 1, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, whitePx);
  glBindTexture(GL_TEXTURE_2D, 0);

  glGenBuffers(1, &g_vbo);
  glGenBuffers(1, &g_ibo);
  std::vector<uint16_t> indices(kMaxBatchQuads * 6);
  for (uint32_t q = 0; q < kMaxBatchQuads; ++q) {
    uint16_t b = (uint16_t)(q * 4u);
    indices[q * 6 + 0] = (uint16_t)(b + 0);
    indices[q * 6 + 1] = (uint16_t)(b + 1);
    indices[q * 6 + 2] = (uint16_t)(b + 2);
    indices[q * 6 + 3] = (uint16_t)(b + 2);
    indices[q * 6 + 4] = (uint16_t)(b + 3);
    indices[q * 6 + 5] = (uint16_t)(b + 0);
  }
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, g_ibo);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER,
               (GLsizei)(indices.size() * sizeof(uint16_t)),
               indices.data(),
               GL_STATIC_DRAW);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);

  g_batchVerts.resize(kMaxBatchQuads * 4);
  g_batchQuadCount = 0;
  return true;
}

void applyGlComposite(GfxComposite comp) {
  switch (comp) {
    case GFX_COMP_SOURCE_ATOP:
      glBlendFuncSeparate(GL_DST_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_DST_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
      break;
    case GFX_COMP_DESTINATION_OUT:
      glBlendFuncSeparate(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE_MINUS_SRC_ALPHA);
      break;
    case GFX_COMP_LIGHTER:
      glBlendFuncSeparate(GL_ONE, GL_ONE, GL_ONE, GL_ONE);
      break;
    case GFX_COMP_COPY:
      glBlendFuncSeparate(GL_ONE, GL_ZERO, GL_ONE, GL_ZERO);
      break;
    case GFX_COMP_SOURCE_OVER:
    default:
      glBlendFuncSeparate(GL_ONE, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
      break;
  }
}

int toNvgComposite(GfxComposite comp) {
  switch (comp) {
    case GFX_COMP_SOURCE_ATOP:     return NVG_ATOP;
    case GFX_COMP_DESTINATION_OUT: return NVG_DESTINATION_OUT;
    case GFX_COMP_LIGHTER:         return NVG_LIGHTER;
    case GFX_COMP_COPY:            return NVG_COPY;
    case GFX_COMP_SOURCE_OVER:
    default:                       return NVG_SOURCE_OVER;
  }
}

// ── Isolamento estrito entre Lote vitaGL e NanoVG ─────────────────────────────

void flushBatch() {
  if (g_batchQuadCount == 0) return;
  ++g_frameBatchFlushes;

  glUseProgram(g_prog);
  glDisable(GL_CULL_FACE);
  glDisable(GL_DEPTH_TEST);
  glDisable(GL_STENCIL_TEST);
  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  glEnable(GL_BLEND);
  applyGlComposite(g_batchComp);

  if (g_batchScissorOn) {
    glEnable(GL_SCISSOR_TEST);
    glScissor(g_batchScissor[0], g_batchScissor[1], g_batchScissor[2], g_batchScissor[3]);
  } else {
    glDisable(GL_SCISSOR_TEST);
  }

  float viewW = (float)gfx_surface_w(g_currentSurface);
  float viewH = (float)gfx_surface_h(g_currentSurface);
  glUniform2f(g_locViewSize, viewW, viewH);
  glUniform1i(g_locTex, 0);
  glUniform1f(g_locPremul, g_batchPremul ? 1.0f : 0.0f);

  glActiveTexture(GL_TEXTURE0);
  glBindTexture(GL_TEXTURE_2D, g_batchTex);

  glBindBuffer(GL_ARRAY_BUFFER, g_vbo);
  glBufferData(GL_ARRAY_BUFFER,
               (GLsizei)(g_batchQuadCount * 4u * sizeof(BatchVertex)),
               g_batchVerts.data(),
               GL_STREAM_DRAW);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, g_ibo);

  glEnableVertexAttribArray(0);
  glEnableVertexAttribArray(1);
  glEnableVertexAttribArray(2);
  glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, sizeof(BatchVertex),
                        (const GLvoid*)offsetof(BatchVertex, x));
  glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, sizeof(BatchVertex),
                        (const GLvoid*)offsetof(BatchVertex, u));
  glVertexAttribPointer(2, 4, GL_UNSIGNED_BYTE, GL_TRUE, sizeof(BatchVertex),
                        (const GLvoid*)offsetof(BatchVertex, r));

  glDrawElements(GL_TRIANGLES, (GLsizei)(g_batchQuadCount * 6u), GL_UNSIGNED_SHORT, nullptr);

  // Desvincula tudo para não vazar estado de atributo/buffer para o NanoVG
  glDisableVertexAttribArray(0);
  glDisableVertexAttribArray(1);
  glDisableVertexAttribArray(2);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);
  glBindBuffer(GL_ARRAY_BUFFER, 0);
  glBindTexture(GL_TEXTURE_2D, 0);
  glUseProgram(0);
  glDisable(GL_SCISSOR_TEST);

  g_batchQuadCount = 0;
}

void endNvgPass() {
  if (!g_nvgActive || !g_vg) return;
  nvgEndFrame(g_vg);
  g_nvgActive = false;
}

void ensureNvgPass() {
  flushBatch();
  if (g_nvgActive || !g_vg) return;
  float w = (float)gfx_surface_w(g_currentSurface);
  float h = (float)gfx_surface_h(g_currentSurface);
  float ratio = (g_currentSurface == GFX_MAIN_SURFACE_ID)
                    ? ((float)GFX_VITA_VIEW_W / (float)GFX_SCREEN_CANVAS_W)
                    : 1.0f;
  nvgBeginFrame(g_vg, w, h, ratio);
  g_nvgActive = true;
  ++g_frameNvgPasses;
}

// ── Scissor e enqueue de quads ────────────────────────────────────────────────

void computeGlScissor(int surfaceId,
                      bool hasClip,
                      float clipX,
                      float clipY,
                      float clipW,
                      float clipH,
                      bool* outSkip,
                      bool* outScissorOn,
                      GLint outRect[4]) {
  *outSkip = false;
  if (surfaceId == GFX_MAIN_SURFACE_ID) {
    int vx0 = 0;
    int vy0 = 0;
    int vx1 = GFX_VITA_VIEW_W;
    int vy1 = GFX_VITA_VIEW_H;
    if (hasClip) {
      if (clipW <= 0.0f || clipH <= 0.0f) {
        *outSkip = true;
        return;
      }
      const float sx = (float)GFX_VITA_VIEW_W / (float)GFX_SCREEN_CANVAS_W;
      const float sy = (float)GFX_VITA_VIEW_H / (float)GFX_SCREEN_CANVAS_H;
      vx0 = std::max(vx0, (int)std::lroundf(clipX * sx));
      vy0 = std::max(vy0, (int)std::lroundf(clipY * sy));
      vx1 = std::min(vx1, (int)std::lroundf((clipX + clipW) * sx));
      vy1 = std::min(vy1, (int)std::lroundf((clipY + clipH) * sy));
    }
    int vw = vx1 - vx0;
    int vh = vy1 - vy0;
    if (vw <= 0 || vh <= 0) {
      *outSkip = true;
      return;
    }
    // Mantém scissor ativo na tela principal para proteger as faixas de letterbox (2 px)
    *outScissorOn = true;
    outRect[0] = vx0;
    outRect[1] = GFX_VITA_VIEW_Y + (GFX_VITA_VIEW_H - (vy0 + vh));
    outRect[2] = vw;
    outRect[3] = vh;
    return;
  }

  if (!hasClip) {
    *outScissorOn = false;
    outRect[0] = outRect[1] = outRect[2] = outRect[3] = 0;
    return;
  }
  if (clipW <= 0.0f || clipH <= 0.0f) {
    *outSkip = true;
    return;
  }
  int fboW = gfx_surface_w(surfaceId);
  int fboH = gfx_surface_h(surfaceId);
  int rx0 = std::max(0, (int)std::lroundf(clipX));
  int ry0 = std::max(0, (int)std::lroundf(clipY));
  int rx1 = std::min(fboW, (int)std::lroundf(clipX + clipW));
  int ry1 = std::min(fboH, (int)std::lroundf(clipY + clipH));
  int rw = rx1 - rx0;
  int rh = ry1 - ry0;
  if (rw <= 0 || rh <= 0) {
    *outSkip = true;
    return;
  }
  *outScissorOn = true;
  outRect[0] = rx0;
  outRect[1] = fboH - (ry0 + rh);
  outRect[2] = rw;
  outRect[3] = rh;
}

/**
 * Empilha no batch um quad com 4 cantos arbitrários JÁ transformados (espaço da superfície), em
 * ordem de contorno (0→1→2→3). O índice do batch é 0,1,2 / 2,3,0, então qualquer quad convexo (ou
 * degenerado em triângulo) sai certo; o culling está desligado, então o sentido não importa.
 */
void pushQuadCorners(const float* xy,
                     const float* uv,
                     uint8_t r,
                     uint8_t g,
                     uint8_t b,
                     uint8_t a,
                     GLuint tex,
                     bool premul,
                     GfxComposite comp,
                     bool respectSurfaceClip,
                     const SurfaceState& s) {
  bool skip = false;
  bool scissorOn = false;
  GLint scissor[4] = {0, 0, 0, 0};
  computeGlScissor(g_currentSurface,
                   respectSurfaceClip && s.hasClip,
                   s.clipX,
                   s.clipY,
                   s.clipW,
                   s.clipH,
                   &skip,
                   &scissorOn,
                   scissor);
  if (skip) return;

  if (g_batchQuadCount > 0 &&
      (g_batchQuadCount >= kMaxBatchQuads || g_batchTex != tex || g_batchPremul != premul ||
       g_batchComp != comp || g_batchScissorOn != scissorOn ||
       (scissorOn && std::memcmp(g_batchScissor, scissor, sizeof(scissor)) != 0))) {
    flushBatch();
  }

  if (g_batchQuadCount == 0) {
    g_batchTex = tex;
    g_batchPremul = premul;
    g_batchComp = comp;
    g_batchScissorOn = scissorOn;
    std::memcpy(g_batchScissor, scissor, sizeof(scissor));
  }

  BatchVertex* v = &g_batchVerts[g_batchQuadCount * 4u];
  for (int k = 0; k < 4; ++k) {
    v[k].x = xy[k * 2];
    v[k].y = xy[k * 2 + 1];
    v[k].u = uv[k * 2];
    v[k].v = uv[k * 2 + 1];
    v[k].r = r; v[k].g = g; v[k].b = b; v[k].a = a;
  }

  ++g_batchQuadCount;
}

void pushQuad(float dx,
              float dy,
              float dw,
              float dh,
              float u0,
              float v0,
              float u1,
              float v1,
              const Matrix2D& xf,
              uint8_t r,
              uint8_t g,
              uint8_t b,
              uint8_t a,
              GLuint tex,
              bool premul,
              GfxComposite comp,
              bool respectSurfaceClip,
              const SurfaceState& s) {
  float xy[8];
  transformPoint(xf, dx, dy, &xy[0], &xy[1]);
  transformPoint(xf, dx + dw, dy, &xy[2], &xy[3]);
  transformPoint(xf, dx + dw, dy + dh, &xy[4], &xy[5]);
  transformPoint(xf, dx, dy + dh, &xy[6], &xy[7]);
  const float uv[8] = {u0, v0, u1, v0, u1, v1, u0, v1};
  pushQuadCorners(xy, uv, r, g, b, a, tex, premul, comp, respectSurfaceClip, s);
}

// ── Construção de caminhos e despacho NanoVG ──────────────────────────────────

void appendArcEllipse(SurfaceState* s,
                    float cx,
                    float cy,
                    float rx,
                    float ry,
                    float rot,
                    float a0,
                    float a1,
                    bool ccw) {
  if (rx < 0.0f || ry < 0.0f || !std::isfinite(rx) || !std::isfinite(ry) ||
      !std::isfinite(a0) || !std::isfinite(a1)) {
    return;
  }

  float da = a1 - a0;
  if (!ccw) {
    if (da >= kTau) {
      da = kTau;
    } else if (da < 0.0f) {
      da = std::fmod(da, kTau);
      if (da < 0.0f) da += kTau;
    }
  } else {
    if (da <= -kTau) {
      da = -kTau;
    } else if (da > 0.0f) {
      da = std::fmod(da, kTau);
      if (da > 0.0f) da -= kTau;
    }
  }

  const float cosR = std::cos(rot);
  const float sinR = std::sin(rot);
  const int ndivs = (std::fabs(da) <= 1e-6f)
                        ? 0
                        : std::max(1, std::min(4, (int)std::ceil(std::fabs(da) / kHalfPi)));

  auto evalWorldPt = [&](float ang, float* wx, float* wy) {
    const float lx = rx * std::cos(ang);
    const float ly = ry * std::sin(ang);
    const float px = cx + lx * cosR - ly * sinR;
    const float py = cy + lx * sinR + ly * cosR;
    transformPoint(s->xform, px, py, wx, wy);
  };

  float sx = 0.0f, sy = 0.0f;
  evalWorldPt(a0, &sx, &sy);
  if (!s->hasSubpath) {
    s->path.push_back(PathCmd{PATH_MOVE_TO, sx, sy, 0.0f, 0.0f, 0.0f, 0.0f});
    s->hasSubpath = true;
    s->subStartX = sx;
    s->subStartY = sy;
  } else {
    s->path.push_back(PathCmd{PATH_LINE_TO, sx, sy, 0.0f, 0.0f, 0.0f, 0.0f});
  }
  s->curX = sx;
  s->curY = sy;

  if (ndivs == 0) return;

  const float hda = (da / (float)ndivs) * 0.5f;
  const float sinHda = std::sin(hda);
  float kappa = (std::fabs(sinHda) > 1e-6f)
                    ? std::fabs(4.0f / 3.0f * (1.0f - std::cos(hda)) / sinHda)
                    : 0.0f;
  if (ccw) kappa = -kappa;

  float prevPx = 0.0f, prevPy = 0.0f;
  float prevTx = 0.0f, prevTy = 0.0f;
  for (int i = 0; i <= ndivs; ++i) {
    const float a = a0 + da * ((float)i / (float)ndivs);
    const float ca = std::cos(a);
    const float sa = std::sin(a);
    const float lx = rx * ca;
    const float ly = ry * sa;
    const float ltx = -rx * sa * kappa;
    const float lty = ry * ca * kappa;
    const float px = cx + lx * cosR - ly * sinR;
    const float py = cy + lx * sinR + ly * cosR;
    const float tx = ltx * cosR - lty * sinR;
    const float ty = ltx * sinR + lty * cosR;

    if (i > 0) {
      float c1x, c1y, c2x, c2y, ex, ey;
      transformPoint(s->xform, prevPx + prevTx, prevPy + prevTy, &c1x, &c1y);
      transformPoint(s->xform, px - tx, py - ty, &c2x, &c2y);
      transformPoint(s->xform, px, py, &ex, &ey);
      s->path.push_back(PathCmd{PATH_BEZIER_TO, c1x, c1y, c2x, c2y, ex, ey});
      s->curX = ex;
      s->curY = ey;
    }
    prevPx = px;
    prevPy = py;
    prevTx = tx;
    prevTy = ty;
  }
}

void applyClipFromPath(SurfaceState* s) {
  float surfW = (float)gfx_surface_w(g_currentSurface);
  float surfH = (float)gfx_surface_h(g_currentSurface);

  bool any = false;
  float minX = 0.0f, minY = 0.0f, maxX = 0.0f, maxY = 0.0f;
  auto expand = [&](float x, float y) {
    if (!any) {
      minX = maxX = x;
      minY = maxY = y;
      any = true;
    } else {
      minX = std::min(minX, x);
      minY = std::min(minY, y);
      maxX = std::max(maxX, x);
      maxY = std::max(maxY, y);
    }
  };

  for (size_t i = 0; i < s->path.size(); ++i) {
    const PathCmd& c = s->path[i];
    if (c.type == PATH_MOVE_TO || c.type == PATH_LINE_TO) {
      expand(c.x1, c.y1);
    } else if (c.type == PATH_BEZIER_TO) {
      expand(c.x1, c.y1);
      expand(c.x2, c.y2);
      expand(c.x3, c.y3);
    }
  }

  float bx0 = 0.0f, by0 = 0.0f, bx1 = 0.0f, by1 = 0.0f;
  if (any) {
    bx0 = std::max(0.0f, minX);
    by0 = std::max(0.0f, minY);
    bx1 = std::min(surfW, maxX);
    by1 = std::min(surfH, maxY);
  }
  if (bx1 < bx0) bx1 = bx0;
  if (by1 < by0) by1 = by0;

  if (!s->hasClip) {
    s->hasClip = true;
    s->clipX = bx0;
    s->clipY = by0;
    s->clipW = bx1 - bx0;
    s->clipH = by1 - by0;
  } else {
    float ix0 = std::max(s->clipX, bx0);
    float iy0 = std::max(s->clipY, by0);
    float ix1 = std::min(s->clipX + s->clipW, bx1);
    float iy1 = std::min(s->clipY + s->clipH, by1);
    s->clipX = ix0;
    s->clipY = iy0;
    s->clipW = std::max(0.0f, ix1 - ix0);
    s->clipH = std::max(0.0f, iy1 - iy0);
  }
}

bool prepareNvgState(const SurfaceState& s) {
  nvgReset(g_vg);
  nvgResetTransform(g_vg);

  if (g_currentSurface == GFX_MAIN_SURFACE_ID) {
    float sx0 = 0.0f, sy0 = 0.0f;
    float sx1 = (float)GFX_SCREEN_CANVAS_W;
    float sy1 = (float)GFX_SCREEN_CANVAS_H;
    if (s.hasClip) {
      if (s.clipW <= 0.0f || s.clipH <= 0.0f) return false;
      sx0 = std::max(sx0, s.clipX);
      sy0 = std::max(sy0, s.clipY);
      sx1 = std::min(sx1, s.clipX + s.clipW);
      sy1 = std::min(sy1, s.clipY + s.clipH);
    }
    if (sx1 <= sx0 || sy1 <= sy0) return false;
    nvgScissor(g_vg, sx0, sy0, sx1 - sx0, sy1 - sy0);
  } else {
    if (s.hasClip) {
      if (s.clipW <= 0.0f || s.clipH <= 0.0f) return false;
      nvgScissor(g_vg, s.clipX, s.clipY, s.clipW, s.clipH);
    } else {
      nvgResetScissor(g_vg);
    }
  }

  nvgGlobalCompositeOperation(g_vg, toNvgComposite(s.composite));
  nvgGlobalAlpha(g_vg, s.globalAlpha);
  return true;
}

void applyNvgFillPaint(const SurfaceState& s) {
  if (s.fillType == PAINT_LINEAR_GRAD) {
    NVGpaint p = nvgLinearGradient(g_vg,
                                   s.linearGrad.x0,
                                   s.linearGrad.y0,
                                   s.linearGrad.x1,
                                   s.linearGrad.y1,
                                   u32ToNvgColor(s.linearGrad.c0),
                                   u32ToNvgColor(s.linearGrad.c1));
    nvgFillPaint(g_vg, p);
  } else if (s.fillType == PAINT_RADIAL_GRAD) {
    const float r0 = s.radialGrad.r0;
    const float r1 = s.radialGrad.r1;
    NVGpaint p;
    if (r0 <= r1) {
      p = nvgRadialGradient(g_vg,
                            s.radialGrad.x1,
                            s.radialGrad.y1,
                            r0,
                            r1,
                            u32ToNvgColor(s.radialGrad.c0),
                            u32ToNvgColor(s.radialGrad.c1));
    } else {
      p = nvgRadialGradient(g_vg,
                            s.radialGrad.x1,
                            s.radialGrad.y1,
                            r1,
                            r0,
                            u32ToNvgColor(s.radialGrad.c1),
                            u32ToNvgColor(s.radialGrad.c0));
    }
    nvgFillPaint(g_vg, p);
  } else {
    nvgFillColor(g_vg, u32ToNvgColor(s.fillColor));
  }
}

/**
 * Reproduz `s.path` (já em coordenadas de superfície) no NanoVG filtrando
 * subcaminhos degenerados de 1 ponto para evitar underflow em `nanovg.c`.
 */
bool replayPathToNvg(const std::vector<PathCmd>& path) {
  if (path.empty()) return false;
  nvgBeginPath(g_vg);

  bool anyEmitted = false;
  size_t i = 0;
  while (i < path.size()) {
    if (path[i].type != PATH_MOVE_TO) {
      ++i;
      continue;
    }
    size_t start = i;
    size_t end = start + 1;
    bool hasExtent = false;
    const float x0 = path[start].x1;
    const float y0 = path[start].y1;

    while (end < path.size() && path[end].type != PATH_MOVE_TO) {
      const PathCmd& c = path[end];
      if (c.type == PATH_LINE_TO) {
        if (std::fabs(c.x1 - x0) > 1e-4f || std::fabs(c.y1 - y0) > 1e-4f) {
          hasExtent = true;
        }
      } else if (c.type == PATH_BEZIER_TO) {
        if (std::fabs(c.x1 - x0) > 1e-4f || std::fabs(c.y1 - y0) > 1e-4f ||
            std::fabs(c.x2 - x0) > 1e-4f || std::fabs(c.y2 - y0) > 1e-4f ||
            std::fabs(c.x3 - x0) > 1e-4f || std::fabs(c.y3 - y0) > 1e-4f) {
          hasExtent = true;
        }
      }
      ++end;
    }

    if (hasExtent) {
      anyEmitted = true;
      for (size_t k = start; k < end; ++k) {
        const PathCmd& c = path[k];
        switch (c.type) {
          case PATH_MOVE_TO:
            nvgMoveTo(g_vg, c.x1, c.y1);
            break;
          case PATH_LINE_TO:
            nvgLineTo(g_vg, c.x1, c.y1);
            break;
          case PATH_BEZIER_TO:
            nvgBezierTo(g_vg, c.x1, c.y1, c.x2, c.y2, c.x3, c.y3);
            break;
          case PATH_CLOSE:
            nvgClosePath(g_vg);
            break;
        }
      }
    }
    i = end;
  }

  return anyEmitted;
}

void drawNvgPath(const SurfaceState& s, bool isFill) {
  if (s.path.empty()) return;
  ensureNvgPass();
  if (!prepareNvgState(s)) return;
  if (!replayPathToNvg(s.path)) return;

  // Aplica matriz da superfície para escala de traço e projeção de gradientes
  nvgTransform(g_vg, s.xform.m[0], s.xform.m[1], s.xform.m[2], s.xform.m[3], s.xform.m[4], s.xform.m[5]);
  if (isFill) {
    applyNvgFillPaint(s);
    nvgFill(g_vg);
  } else {
    nvgStrokeColor(g_vg, u32ToNvgColor(s.strokeColor));
    nvgStrokeWidth(g_vg, s.lineWidth);
    nvgStroke(g_vg);
  }
}

void drawNvgRect(const SurfaceState& s, float x, float y, float w, float h, bool isFill) {
  ensureNvgPass();
  if (!prepareNvgState(s)) return;

  nvgTransform(g_vg, s.xform.m[0], s.xform.m[1], s.xform.m[2], s.xform.m[3], s.xform.m[4], s.xform.m[5]);
  nvgBeginPath(g_vg);
  nvgRect(g_vg, x, y, w, h);
  if (isFill) {
    applyNvgFillPaint(s);
    nvgFill(g_vg);
  } else {
    nvgStrokeColor(g_vg, u32ToNvgColor(s.strokeColor));
    nvgStrokeWidth(g_vg, s.lineWidth);
    nvgStroke(g_vg);
  }
}

}  // namespace

// ── API pública (`vita/src/gfx.h`) ────────────────────────────────────────────

bool gfx_init() {
  if (g_initialized) return true;

  vita_boot_log("vglInitExtended_begin");
  // ATENÇÃO: vglInitExtended retorna `res_fallback` (GL_FALSE = resolução nativa aceita sem fallback;
  // GL_TRUE = houve fallback de resolução). NÃO é um código de erro!
  const GLboolean resFallback = vglInitExtended(
      0, GFX_VITA_SCREEN_W, GFX_VITA_SCREEN_H,
      16 * 1024 * 1024, SCE_GXM_MULTISAMPLE_NONE);
  vita_boot_log(resFallback ? "vglInitExtended_ok_fallback" : "vglInitExtended_ok");
  vglWaitVblankStart(GL_TRUE);

  vita_boot_log("nvgCreateGLES2_begin");
  g_vg = nvgCreateGLES2(NVG_STENCIL_STROKES);
  if (!g_vg) {
    vita_boot_log("nvgCreateGLES2_FAILED");
    std::fprintf(stderr, "[gfx_cmd] nvgCreateGLES2 falhou\n");
    return false;
  }
  vita_boot_log("nvgCreateGLES2_ok");

  vita_boot_log("createBatchPipeline_begin");
  if (!createBatchPipeline()) {
    vita_boot_log("createBatchPipeline_FAILED");
    gfx_shutdown();
    return false;
  }
  vita_boot_log("createBatchPipeline_ok");

  g_surfaces.clear();
  ensureSurfaceState(GFX_MAIN_SURFACE_ID);
  g_currentSurface = GFX_MAIN_SURFACE_ID;
  g_nvgActive = false;
  g_initialized = true;

  // Frame de aquecimento: o `vglInitExtended` deixa uma cena da tela aberta, e tudo que for desenhado
  // em FBO nesse 1º frame ANTES do primeiro desenho real na tela se perde (o glClear não conta). Era
  // o que apagava o cenário da Fase 1: as camadas de parallax são pintadas uma única vez, no início
  // do 1º render, e saíam vazias. Fechar esse frame aqui (um quad invisível na tela + swap) faz o
  // 1º frame do jogo já ser um frame normal.
  gfx_begin_frame();
  pushQuad(0.0f, 0.0f, 1.0f, 1.0f,
           0.0f, 0.0f, 1.0f, 1.0f,
           identityMatrix(),
           0, 0, 0, 0,
           g_whiteTex,
           false,
           GFX_COMP_SOURCE_OVER,
           false,
           ensureSurfaceState(GFX_MAIN_SURFACE_ID));
  gfx_end_frame();
  vita_boot_log("warmup_frame_ok");
  return true;
}

void gfx_shutdown() {
  if (!g_initialized && !g_vg) return;

  endNvgPass();
  flushBatch();
  gfx_atlas_shutdown();

  if (g_putTex != 0) {
    glDeleteTextures(1, &g_putTex);
    g_putTex = 0;
  }
  if (g_whiteTex != 0) {
    glDeleteTextures(1, &g_whiteTex);
    g_whiteTex = 0;
  }
  if (g_ibo != 0) {
    glDeleteBuffers(1, &g_ibo);
    g_ibo = 0;
  }
  if (g_vbo != 0) {
    glDeleteBuffers(1, &g_vbo);
    g_vbo = 0;
  }
  if (g_prog != 0) {
    glDeleteProgram(g_prog);
    g_prog = 0;
  }
  if (g_vertShader != 0) {
    glDeleteShader(g_vertShader);
    g_vertShader = 0;
  }
  if (g_fragShader != 0) {
    glDeleteShader(g_fragShader);
    g_fragShader = 0;
  }

  if (g_vg) {
    nvgDeleteGLES2(g_vg);
    g_vg = nullptr;
  }

  g_surfaces.clear();
  g_batchVerts.clear();
  g_putScratch.clear();
  g_currentSurface = GFX_MAIN_SURFACE_ID;
  g_initialized = false;
}

void gfx_begin_frame() {
  if (!g_initialized) return;

  endNvgPass();
  flushBatch();

  g_currentSurface = GFX_MAIN_SURFACE_ID;
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  glDisable(GL_SCISSOR_TEST);
  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  glStencilMask(0xffu);
  glViewport(0, 0, GFX_VITA_SCREEN_W, GFX_VITA_SCREEN_H);
  glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
  glClearStencil(0);
  glClear(GL_COLOR_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);
  glViewport(0, GFX_VITA_VIEW_Y, GFX_VITA_VIEW_W, GFX_VITA_VIEW_H);
}

void gfx_end_frame() {
  if (!g_initialized) return;

  endNvgPass();
  flushBatch();
  // has_commondialog = GL_FALSE (argumento de vglSwapBuffers NÃO é vsync)
  vglSwapBuffers(GL_FALSE);
}

void gfx_flush(const float* buf, uint32_t floatCount) {
  if (!g_initialized || !buf || floatCount == 0) return;
  const SceUInt64 flushStartUs = sceKernelGetProcessTimeWide();

  gfx_surface_bind(g_currentSurface);

  uint32_t i = 0;
  while (i < floatCount) {
    const float opF = buf[i++];
    if (!std::isfinite(opF)) break;
    const int op = (int)opF;
    if (op < 1 || op > OP_MAX_VALID) break;

    const uint32_t need = GFX_OP_PAYLOAD[op];
    if (i + need > floatCount) break;
    const float* p = buf + i;
    i += need;

    SurfaceState& s = ensureSurfaceState(g_currentSurface);

    switch (op) {
      case OP_SET_SURFACE: {
        int target = (int)p[0];
        if (target != g_currentSurface &&
            (target == GFX_MAIN_SURFACE_ID || gfx_surface_texture(target) != 0)) {
          endNvgPass();
          flushBatch();
          g_currentSurface = target;
          ensureSurfaceState(g_currentSurface);
          gfx_surface_bind(g_currentSurface);
        }
        break;
      }

      case OP_SAVE: {
        s.stack.push_back(SavedState{
            s.xform,
            s.globalAlpha,
            s.fillType,
            s.fillColor,
            s.linearGrad,
            s.radialGrad,
            s.strokeColor,
            s.lineWidth,
            s.composite,
            s.hasClip,
            s.clipX,
            s.clipY,
            s.clipW,
            s.clipH,
        });
        break;
      }

      case OP_RESTORE: {
        if (!s.stack.empty()) {
          const SavedState& top = s.stack.back();
          s.xform = top.xform;
          s.globalAlpha = top.globalAlpha;
          s.fillType = top.fillType;
          s.fillColor = top.fillColor;
          s.linearGrad = top.linearGrad;
          s.radialGrad = top.radialGrad;
          s.strokeColor = top.strokeColor;
          s.lineWidth = top.lineWidth;
          s.composite = top.composite;
          s.hasClip = top.hasClip;
          s.clipX = top.clipX;
          s.clipY = top.clipY;
          s.clipW = top.clipW;
          s.clipH = top.clipH;
          s.stack.pop_back();
        }
        break;
      }

      case OP_TRANSLATE: {
        mulMatrix(&s.xform, 1.0f, 0.0f, 0.0f, 1.0f, p[0], p[1]);
        break;
      }

      case OP_SCALE: {
        mulMatrix(&s.xform, p[0], 0.0f, 0.0f, p[1], 0.0f, 0.0f);
        break;
      }

      case OP_ROTATE: {
        const float cs = std::cos(p[0]);
        const float sn = std::sin(p[0]);
        mulMatrix(&s.xform, cs, sn, -sn, cs, 0.0f, 0.0f);
        break;
      }

      case OP_SET_TRANSFORM: {
        s.xform.m[0] = p[0];
        s.xform.m[1] = p[1];
        s.xform.m[2] = p[2];
        s.xform.m[3] = p[3];
        s.xform.m[4] = p[4];
        s.xform.m[5] = p[5];
        break;
      }

      case OP_GLOBAL_ALPHA: {
        if (std::isfinite(p[0]) && p[0] >= 0.0f && p[0] <= 1.0f) {
          s.globalAlpha = p[0];
        }
        break;
      }

      case OP_FILL_COLOR: {
        s.fillType = PAINT_COLOR;
        s.fillColor = gfx_float_to_u32(p[0]);
        break;
      }

      case OP_STROKE_COLOR: {
        s.strokeColor = gfx_float_to_u32(p[0]);
        break;
      }

      case OP_LINE_WIDTH: {
        if (std::isfinite(p[0]) && p[0] > 0.0f) {
          s.lineWidth = p[0];
        }
        break;
      }

      case OP_FILL_RECT: {
        const float x = p[0], y = p[1], w = p[2], h = p[3];
        if (w == 0.0f || h == 0.0f) break;
        if (s.fillType == PAINT_COLOR) {
          endNvgPass();
          const uint32_t c = s.fillColor;
          pushQuad(x, y, w, h,
                   0.0f, 0.0f, 1.0f, 1.0f,
                   s.xform,
                   gfx_rgba_r(c),
                   gfx_rgba_g(c),
                   gfx_rgba_b(c),
                   mulByteAlpha(gfx_rgba_a(c), s.globalAlpha),
                   g_whiteTex,
                   false,
                   s.composite,
                   true,
                   s);
        } else {
          drawNvgRect(s, x, y, w, h, true);
        }
        break;
      }

      case OP_FILL_QUAD: {
        // Quad de 4 cantos arbitrários (extensão `fillQuad` do shim): com cor sólida vai direto
        // para o batch, sem o preenchimento por stencil do NanoVG. Usado no tubo da Fase Bônus.
        if (s.fillType == PAINT_COLOR) {
          endNvgPass();
          float xy[8];
          for (int k = 0; k < 4; ++k) transformPoint(s.xform, p[k * 2], p[k * 2 + 1], &xy[k * 2], &xy[k * 2 + 1]);
          static const float kUv[8] = {0.0f, 0.0f, 1.0f, 0.0f, 1.0f, 1.0f, 0.0f, 1.0f};
          const uint32_t c = s.fillColor;
          pushQuadCorners(xy, kUv,
                          gfx_rgba_r(c), gfx_rgba_g(c), gfx_rgba_b(c),
                          mulByteAlpha(gfx_rgba_a(c), s.globalAlpha),
                          g_whiteTex, false, s.composite, true, s);
        } else {
          // Gradiente: cai no caminho NanoVG com um polígono de 4 pontos, preservando o path atual.
          std::vector<PathCmd> savedPath;
          savedPath.swap(s.path);
          const bool savedHas = s.hasSubpath;
          for (int k = 0; k < 4; ++k) {
            float wx = 0.0f, wy = 0.0f;
            transformPoint(s.xform, p[k * 2], p[k * 2 + 1], &wx, &wy);
            s.path.push_back(PathCmd{k == 0 ? PATH_MOVE_TO : PATH_LINE_TO, wx, wy, 0.0f, 0.0f, 0.0f, 0.0f});
          }
          s.path.push_back(PathCmd{PATH_CLOSE, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f});
          s.hasSubpath = true;
          drawNvgPath(s, true);
          s.path.swap(savedPath);
          s.hasSubpath = savedHas;
        }
        break;
      }

      case OP_STROKE_RECT: {
        const float x = p[0], y = p[1], w = p[2], h = p[3];
        if (w == 0.0f && h == 0.0f) break;
        drawNvgRect(s, x, y, w, h, false);
        break;
      }

      case OP_CLEAR_RECT: {
        const float x = p[0], y = p[1], w = p[2], h = p[3];
        if (w == 0.0f || h == 0.0f) break;
        endNvgPass();
        pushQuad(x, y, w, h,
                 0.0f, 0.0f, 1.0f, 1.0f,
                 s.xform,
                 0, 0, 0, 0,
                 g_whiteTex,
                 false,
                 GFX_COMP_COPY,
                 true,
                 s);
        break;
      }

      case OP_SPRITE: {
        const int page = (int)p[0];
        const GLuint tex = (GLuint)gfx_atlas_texture(page);
        const int texW = gfx_atlas_page_w(page);
        const int texH = gfx_atlas_page_h(page);
        const float sx = p[1], sy = p[2], sw = p[3], sh = p[4];
        const float dx = p[5], dy = p[6], dw = p[7], dh = p[8];
        const bool flipX = p[9] > 0.5f;
        if (tex == 0 || texW <= 0 || texH <= 0 || sw <= 0.0f || sh <= 0.0f ||
            dw == 0.0f || dh == 0.0f) {
          break;
        }
        endNvgPass();
        float u0 = sx / (float)texW;
        float u1 = (sx + sw) / (float)texW;
        if (flipX) std::swap(u0, u1);
        const float v0 = sy / (float)texH;
        const float v1 = (sy + sh) / (float)texH;
        pushQuad(dx, dy, dw, dh,
                 u0, v0, u1, v1,
                 s.xform,
                 255, 255, 255, mulByteAlpha(255, s.globalAlpha),
                 tex,
                 false,
                 s.composite,
                 true,
                 s);
        break;
      }

      case OP_DRAW_SURFACE: {
        const int srcId = (int)p[0];
        const GLuint tex = (GLuint)gfx_surface_texture(srcId);
        const int fboW = gfx_surface_w(srcId);
        const int fboH = gfx_surface_h(srcId);
        const float sx = p[1], sy = p[2], sw = p[3], sh = p[4];
        const float dx = p[5], dy = p[6], dw = p[7], dh = p[8];
        if (tex == 0 || fboW <= 0 || fboH <= 0 || sw == 0.0f || sh == 0.0f ||
            dw == 0.0f || dh == 0.0f) {
          break;
        }
        endNvgPass();
        const float u0 = sx / (float)fboW;
        const float u1 = (sx + sw) / (float)fboW;
        // FBO em OpenGL armazena topo lógico em v = 1.0 e base lógica em v = 0.0
        const float v0 = 1.0f - (sy / (float)fboH);
        const float v1 = 1.0f - ((sy + sh) / (float)fboH);
        pushQuad(dx, dy, dw, dh,
                 u0, v0, u1, v1,
                 s.xform,
                 255, 255, 255, mulByteAlpha(255, s.globalAlpha),
                 tex,
                 true,
                 s.composite,
                 true,
                 s);
        break;
      }

      case OP_BEGIN_PATH: {
        s.path.clear();
        s.hasSubpath = false;
        s.curX = s.curY = s.subStartX = s.subStartY = 0.0f;
        break;
      }

      case OP_CLOSE_PATH: {
        if (s.hasSubpath) {
          s.path.push_back(PathCmd{PATH_CLOSE, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f});
          s.curX = s.subStartX;
          s.curY = s.subStartY;
        }
        break;
      }

      case OP_MOVE_TO: {
        float wx = 0.0f, wy = 0.0f;
        transformPoint(s.xform, p[0], p[1], &wx, &wy);
        s.path.push_back(PathCmd{PATH_MOVE_TO, wx, wy, 0.0f, 0.0f, 0.0f, 0.0f});
        s.hasSubpath = true;
        s.subStartX = s.curX = wx;
        s.subStartY = s.curY = wy;
        break;
      }

      case OP_LINE_TO: {
        float wx = 0.0f, wy = 0.0f;
        transformPoint(s.xform, p[0], p[1], &wx, &wy);
        if (!s.hasSubpath) {
          s.path.push_back(PathCmd{PATH_MOVE_TO, wx, wy, 0.0f, 0.0f, 0.0f, 0.0f});
          s.hasSubpath = true;
          s.subStartX = wx;
          s.subStartY = wy;
        } else {
          s.path.push_back(PathCmd{PATH_LINE_TO, wx, wy, 0.0f, 0.0f, 0.0f, 0.0f});
        }
        s.curX = wx;
        s.curY = wy;
        break;
      }

      case OP_ARC: {
        appendArcEllipse(&s, p[0], p[1], p[2], p[2], 0.0f, p[3], p[4], p[5] > 0.5f);
        break;
      }

      case OP_ELLIPSE: {
        appendArcEllipse(&s, p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7] > 0.5f);
        break;
      }

      case OP_QUAD_TO: {
        float tcpx = 0.0f, tcpy = 0.0f, tx = 0.0f, ty = 0.0f;
        transformPoint(s.xform, p[0], p[1], &tcpx, &tcpy);
        transformPoint(s.xform, p[2], p[3], &tx, &ty);
        if (!s.hasSubpath) {
          s.path.push_back(PathCmd{PATH_MOVE_TO, tcpx, tcpy, 0.0f, 0.0f, 0.0f, 0.0f});
          s.hasSubpath = true;
          s.subStartX = s.curX = tcpx;
          s.subStartY = s.curY = tcpy;
        }
        const float x0 = s.curX;
        const float y0 = s.curY;
        const float c1x = x0 + (2.0f / 3.0f) * (tcpx - x0);
        const float c1y = y0 + (2.0f / 3.0f) * (tcpy - y0);
        const float c2x = tx + (2.0f / 3.0f) * (tcpx - tx);
        const float c2y = ty + (2.0f / 3.0f) * (tcpy - ty);
        s.path.push_back(PathCmd{PATH_BEZIER_TO, c1x, c1y, c2x, c2y, tx, ty});
        s.curX = tx;
        s.curY = ty;
        break;
      }

      case OP_RECT: {
        const float rx = p[0], ry = p[1], rw = p[2], rh = p[3];
        float x0, y0, x1, y1, x2, y2, x3, y3;
        transformPoint(s.xform, rx, ry, &x0, &y0);
        transformPoint(s.xform, rx, ry + rh, &x1, &y1);
        transformPoint(s.xform, rx + rw, ry + rh, &x2, &y2);
        transformPoint(s.xform, rx + rw, ry, &x3, &y3);
        s.path.push_back(PathCmd{PATH_MOVE_TO, x0, y0, 0.0f, 0.0f, 0.0f, 0.0f});
        s.path.push_back(PathCmd{PATH_LINE_TO, x1, y1, 0.0f, 0.0f, 0.0f, 0.0f});
        s.path.push_back(PathCmd{PATH_LINE_TO, x2, y2, 0.0f, 0.0f, 0.0f, 0.0f});
        s.path.push_back(PathCmd{PATH_LINE_TO, x3, y3, 0.0f, 0.0f, 0.0f, 0.0f});
        s.path.push_back(PathCmd{PATH_CLOSE, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f});
        s.hasSubpath = true;
        s.subStartX = s.curX = x0;
        s.subStartY = s.curY = y0;
        break;
      }

      case OP_FILL: {
        drawNvgPath(s, true);
        break;
      }

      case OP_STROKE: {
        drawNvgPath(s, false);
        break;
      }

      case OP_CLIP: {
        applyClipFromPath(&s);
        break;
      }

      case OP_LINEAR_GRAD: {
        s.fillType = PAINT_LINEAR_GRAD;
        s.linearGrad = LinearGradData{
            p[0], p[1], p[2], p[3],
            gfx_float_to_u32(p[4]),
            gfx_float_to_u32(p[5]),
        };
        break;
      }

      case OP_RADIAL_GRAD: {
        s.fillType = PAINT_RADIAL_GRAD;
        s.radialGrad = RadialGradData{
            p[0], p[1], p[2],
            p[3], p[4], p[5],
            gfx_float_to_u32(p[6]),
            gfx_float_to_u32(p[7]),
        };
        break;
      }

      case OP_COMPOSITE: {
        const int mode = (int)p[0];
        if (mode >= GFX_COMP_SOURCE_OVER && mode <= GFX_COMP_COPY) {
          s.composite = (GfxComposite)mode;
        } else {
          s.composite = GFX_COMP_SOURCE_OVER;
        }
        break;
      }

      default:
        break;
    }
  }

  // Fecha qualquer passe/lote pendente preservando a ordem exata entre chamadas de gfx_flush
  endNvgPass();
  flushBatch();
  g_frameFlushUs += static_cast<uint64_t>(sceKernelGetProcessTimeWide() - flushStartUs);
}

int gfx_create_surface(int w, int h) {
  if (!g_initialized) return -1;

  endNvgPass();
  flushBatch();

  const int id = gfx_surface_create(w, h);
  if (id > 0) {
    ensureSurfaceState(id);
  }
  gfx_surface_bind(g_currentSurface);
  return id;
}

void gfx_put_pixels(int id, int x, int y, int w, int h, const uint8_t* rgba) {
  if (!g_initialized || !rgba || w <= 0 || h <= 0) return;

  endNvgPass();
  flushBatch();

  if (id > 0) {
    const GLuint tex = (GLuint)gfx_surface_texture(id);
    const int fboW = gfx_surface_w(id);
    const int fboH = gfx_surface_h(id);
    if (tex == 0 || fboW <= 0 || fboH <= 0) return;

    const int srcX0 = std::max(0, -x);
    const int srcY0 = std::max(0, -y);
    const int dstX0 = std::max(0, x);
    const int dstY0 = std::max(0, y);
    const int dstX1 = std::min(fboW, x + w);
    const int dstY1 = std::min(fboH, y + h);
    const int cw = dstX1 - dstX0;
    const int ch = dstY1 - dstY0;
    if (cw <= 0 || ch <= 0) return;

    g_putScratch.resize((size_t)cw * (size_t)ch * 4u);
    for (int row = 0; row < ch; ++row) {
      const int srcRow = srcY0 + (ch - 1 - row);
      const uint8_t* src = rgba + (((size_t)srcRow * (size_t)w + (size_t)srcX0) * 4u);
      uint8_t* dst = g_putScratch.data() + ((size_t)row * (size_t)cw * 4u);
      for (int col = 0; col < cw; ++col) {
        const uint8_t a = src[col * 4 + 3];
        if (a == 255) {
          dst[col * 4 + 0] = src[col * 4 + 0];
          dst[col * 4 + 1] = src[col * 4 + 1];
          dst[col * 4 + 2] = src[col * 4 + 2];
          dst[col * 4 + 3] = 255;
        } else if (a == 0) {
          dst[col * 4 + 0] = 0;
          dst[col * 4 + 1] = 0;
          dst[col * 4 + 2] = 0;
          dst[col * 4 + 3] = 0;
        } else {
          dst[col * 4 + 0] = (uint8_t)(((unsigned)src[col * 4 + 0] * a + 127u) / 255u);
          dst[col * 4 + 1] = (uint8_t)(((unsigned)src[col * 4 + 1] * a + 127u) / 255u);
          dst[col * 4 + 2] = (uint8_t)(((unsigned)src[col * 4 + 2] * a + 127u) / 255u);
          dst[col * 4 + 3] = a;
        }
      }
    }

    if (g_currentSurface == id) {
      glBindFramebuffer(GL_FRAMEBUFFER, 0);
    }
    glBindTexture(GL_TEXTURE_2D, tex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexSubImage2D(GL_TEXTURE_2D, 0, dstX0, fboH - dstY0 - ch, cw, ch,
                    GL_RGBA, GL_UNSIGNED_BYTE, g_putScratch.data());
    glBindTexture(GL_TEXTURE_2D, 0);
    gfx_surface_bind(g_currentSurface);
    return;
  }

  if (id == GFX_MAIN_SURFACE_ID) {
    if (g_putTex == 0) {
      glGenTextures(1, &g_putTex);
    }
    glBindTexture(GL_TEXTURE_2D, g_putTex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    glBindTexture(GL_TEXTURE_2D, 0);

    const int prevSurface = g_currentSurface;
    g_currentSurface = GFX_MAIN_SURFACE_ID;
    gfx_surface_bind(GFX_MAIN_SURFACE_ID);
    const SurfaceState& mainState = ensureSurfaceState(GFX_MAIN_SURFACE_ID);
    pushQuad((float)x, (float)y, (float)w, (float)h,
             0.0f, 0.0f, 1.0f, 1.0f,
             identityMatrix(),
             255, 255, 255, 255,
             g_putTex,
             false,
             GFX_COMP_COPY,
             false,
             mainState);
    flushBatch();

    if (prevSurface != GFX_MAIN_SURFACE_ID) {
      g_currentSurface = prevSurface;
      gfx_surface_bind(g_currentSurface);
    }
  }
}

void gfx_draw_debug_text(int x, int y, int scale, uint32_t rgba, const char* text) {
  if (!g_initialized || !text || !*text || scale <= 0) return;

  endNvgPass();
  flushBatch();

  const int prevSurface = g_currentSurface;
  if (g_currentSurface != GFX_MAIN_SURFACE_ID) {
    g_currentSurface = GFX_MAIN_SURFACE_ID;
    gfx_surface_bind(GFX_MAIN_SURFACE_ID);
  }

  const SurfaceState& mainState = ensureSurfaceState(GFX_MAIN_SURFACE_ID);
  const Matrix2D idXf = identityMatrix();
  const uint8_t r = gfx_rgba_r(rgba);
  const uint8_t g = gfx_rgba_g(rgba);
  const uint8_t b = gfx_rgba_b(rgba);
  const uint8_t a = gfx_rgba_a(rgba);
  const float s = (float)scale;

  int cx = x;
  int cy = y;
  for (const char* p = text; *p != '\0'; ++p) {
    unsigned char ch = (unsigned char)*p;
    if (ch == '\n') {
      cx = x;
      cy += 9 * scale;
      continue;
    }
    if (ch == '\r') continue;
    if (ch == '\t') {
      cx += 12 * scale;
      continue;
    }
    if (ch < 32 || ch > 126) ch = '?';
    const uint8_t* cols = kFont5x7[ch - 32];
    for (int col = 0; col < 5; ++col) {
      uint8_t bits = cols[col];
      if (bits == 0) continue;
      for (int row = 0; row < 7; ++row) {
        if ((bits & (1u << row)) != 0) {
          pushQuad((float)(cx + col * scale), (float)(cy + row * scale), s, s,
                   0.0f, 0.0f, 1.0f, 1.0f,
                   idXf, r, g, b, a,
                   g_whiteTex, false, GFX_COMP_SOURCE_OVER, false, mainState);
        }
      }
    }
    cx += 6 * scale;
  }

  flushBatch();

  if (prevSurface != GFX_MAIN_SURFACE_ID) {
    g_currentSurface = prevSurface;
    gfx_surface_bind(g_currentSurface);
  }
}

void gfx_reset_frame_stats() {
  g_frameFlushUs = 0;
  g_frameNvgPasses = 0;
  g_frameBatchFlushes = 0;
}

uint64_t gfx_frame_flush_us() {
  return g_frameFlushUs;
}

uint32_t gfx_frame_nvg_passes() {
  return g_frameNvgPasses;
}

uint32_t gfx_frame_batch_flushes() {
  return g_frameBatchFlushes;
}
