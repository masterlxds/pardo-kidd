/**
 * Carregamento das páginas PNG do atlas de sprites e superfícies offscreen (texturas + pool de FBOs).
 * Implementa `vita/src/gfx_atlas.h` para o backend PS Vita (vitaGL + stb_image).
 */

#include "gfx_atlas.h"
#include "gfx_protocol.h"
#include "vita_paths.h"

#include <vitaGL.h>

#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#endif
#include "../third_party/stb/stb_image.h"
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic pop
#endif

namespace {

struct AtlasPage {
  GLuint tex = 0;
  int w = 0;
  int h = 0;
};

// Superfície offscreen = só a textura de cor. A FBO é emprestada do pool abaixo no momento em que
// alguém desenha nela (`gfx_surface_bind`).
struct OffscreenSurface {
  GLuint tex = 0;
  int w = 0;
  int h = 0;
};

// Pool de FBOs reaproveitadas. Cada FBO do vitaGL ganha um `SceGxmRenderTarget` próprio, e o driver
// GXM só aguenta ~47 deles (`MAX_RENDER_TARGETS_NUM` no vitaGL). Com uma FBO fixa por superfície, a
// Fase 2 passava de 60 e o `sceGxmBeginScene` falhava (data abort em `update_scissor_test` →
// `vglSetUniformData` com buffer de uniforms nulo). Aqui as FBOs são poucas e trocam de textura:
// mesmo tamanho → o vitaGL mantém o render target; tamanho diferente → ele recria o render target e
// o depth/stencil (com descarte adiado pelo garbage collector), então reaproveitar a menos usada é seguro.
struct PooledFbo {
  GLuint fbo = 0;
  GLuint rbo = 0;
  int w = 0;
  int h = 0;
  GLuint attachedTex = 0;
  uint32_t lastUse = 0;
};

// Teto bem abaixo dos ~47 render targets do GXM (o boot já rodava com 21 FBOs fixas). Nenhuma fase
// desenha em mais de 9 tamanhos distintos por frame; a Fase 3 desenha em ~28 superfícies por frame.
constexpr size_t kMaxPooledFbos = 24;

std::vector<AtlasPage> g_pages;
std::vector<OffscreenSurface> g_surfaces;
std::vector<PooledFbo> g_fboPool;
uint32_t g_fboUseClock = 0;

/** Devolve uma FBO do pool já ligada (`glBindFramebuffer`) e com `tex` anexada como cor. */
PooledFbo* acquirePooledFbo(GLuint tex, int w, int h) {
  ++g_fboUseClock;

  PooledFbo* pick = nullptr;
  // 1) FBO que já está com esta textura
  for (PooledFbo& p : g_fboPool) {
    if (p.attachedTex == tex) {
      pick = &p;
      break;
    }
  }
  // 2) cria outra enquanto houver vaga (cada superfície usada com frequência fica com a sua FBO)
  if (!pick && g_fboPool.size() < kMaxPooledFbos) {
    PooledFbo p;
    glGenFramebuffers(1, &p.fbo);
    glGenRenderbuffers(1, &p.rbo);
    if (p.fbo != 0 && p.rbo != 0) {
      glBindFramebuffer(GL_FRAMEBUFFER, p.fbo);
      glBindRenderbuffer(GL_RENDERBUFFER, p.rbo);
      // No vitaGL o renderbuffer só marca "quer stencil"; o depth/stencil real é da FBO (NanoVG precisa dele)
      glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, w, h);
      glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
      glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_STENCIL_ATTACHMENT, GL_RENDERBUFFER, p.rbo);
      glBindRenderbuffer(GL_RENDERBUFFER, 0);
      p.w = w;
      p.h = h;
      p.attachedTex = tex;
      p.lastUse = g_fboUseClock;
      g_fboPool.push_back(p);
      return &g_fboPool.back();
    }
    if (p.rbo != 0) glDeleteRenderbuffers(1, &p.rbo);
    if (p.fbo != 0) glDeleteFramebuffers(1, &p.fbo);
  }
  // 3) pool cheio: reaproveita a menos usada do mesmo tamanho (mantém o render target);
  // 4) senão, a menos usada de qualquer tamanho (o vitaGL recria render target e depth/stencil)
  if (!pick) {
    for (PooledFbo& p : g_fboPool) {
      if (p.w == w && p.h == h && (!pick || p.lastUse < pick->lastUse)) pick = &p;
    }
  }
  if (!pick) {
    for (PooledFbo& p : g_fboPool) {
      if (!pick || p.lastUse < pick->lastUse) pick = &p;
    }
  }
  if (!pick) return nullptr;

  // A FBO precisa estar ligada ANTES de trocar o anexo: assim o vitaGL marca `dirty_framebuffer` e
  // força o reset de cena mesmo se esta FBO for a da cena atual.
  glBindFramebuffer(GL_FRAMEBUFFER, pick->fbo);
  if (pick->attachedTex != tex) {
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
    pick->attachedTex = tex;
    pick->w = w;
    pick->h = h;
  }
  pick->lastUse = g_fboUseClock;
  return pick;
}

bool readWholeFile(const char* path, std::string* out) {
  if (!path || !out) return false;
  FILE* fp = std::fopen(path, "rb");
  if (!fp) return false;

  out->clear();
  char buf[16384];
  while (true) {
    size_t n = std::fread(buf, 1, sizeof(buf), fp);
    if (n > 0) out->append(buf, n);
    if (n < sizeof(buf)) {
      bool err = std::ferror(fp) != 0;
      std::fclose(fp);
      return !err;
    }
  }
}

/** Parser JSON minimalista para extrair `pages[].file` sem depender de biblioteca externa. */
struct JsonScanner {
  const char* p;
  const char* end;

  void skipWs() {
    while (p < end && (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r')) {
      ++p;
    }
  }

  bool consume(char ch) {
    skipWs();
    if (p < end && *p == ch) {
      ++p;
      return true;
    }
    return false;
  }

  bool parseString(std::string* out) {
    skipWs();
    if (p >= end || *p != '"') return false;
    ++p;
    if (out) out->clear();
    while (p < end) {
      char c = *p++;
      if (c == '"') return true;
      if (c == '\\') {
        if (p >= end) return false;
        char esc = *p++;
        switch (esc) {
          case '"':  if (out) out->push_back('"'); break;
          case '\\': if (out) out->push_back('\\'); break;
          case '/':  if (out) out->push_back('/'); break;
          case 'b':  if (out) out->push_back('\b'); break;
          case 'f':  if (out) out->push_back('\f'); break;
          case 'n':  if (out) out->push_back('\n'); break;
          case 'r':  if (out) out->push_back('\r'); break;
          case 't':  if (out) out->push_back('\t'); break;
          case 'u': {
            if (p + 4 > end) return false;
            unsigned code = 0;
            for (int i = 0; i < 4; ++i) {
              char h = p[i];
              unsigned d = 0;
              if (h >= '0' && h <= '9') d = (unsigned)(h - '0');
              else if (h >= 'a' && h <= 'f') d = 10u + (unsigned)(h - 'a');
              else if (h >= 'A' && h <= 'F') d = 10u + (unsigned)(h - 'A');
              else return false;
              code = (code << 4) | d;
            }
            p += 4;
            if (out) {
              if (code < 0x80u) {
                out->push_back((char)code);
              } else if (code < 0x800u) {
                out->push_back((char)(0xc0u | (code >> 6)));
                out->push_back((char)(0x80u | (code & 0x3fu)));
              } else {
                out->push_back((char)(0xe0u | (code >> 12)));
                out->push_back((char)(0x80u | ((code >> 6) & 0x3fu)));
                out->push_back((char)(0x80u | (code & 0x3fu)));
              }
            }
            break;
          }
          default:
            if (out) out->push_back(esc);
            break;
        }
      } else {
        if (out) out->push_back(c);
      }
    }
    return false;
  }

  bool skipValue() {
    skipWs();
    if (p >= end) return false;
    char c = *p;
    if (c == '"') return parseString(nullptr);
    if (c == '{') {
      ++p;
      if (consume('}')) return true;
      while (true) {
        if (!parseString(nullptr) || !consume(':') || !skipValue()) return false;
        if (consume('}')) return true;
        if (!consume(',')) return false;
      }
    }
    if (c == '[') {
      ++p;
      if (consume(']')) return true;
      while (true) {
        if (!skipValue()) return false;
        if (consume(']')) return true;
        if (!consume(',')) return false;
      }
    }
    if (c == 't' && p + 4 <= end && std::memcmp(p, "true", 4) == 0) {
      p += 4;
      return true;
    }
    if (c == 'f' && p + 5 <= end && std::memcmp(p, "false", 5) == 0) {
      p += 5;
      return true;
    }
    if (c == 'n' && p + 4 <= end && std::memcmp(p, "null", 4) == 0) {
      p += 4;
      return true;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
      if (*p == '-') ++p;
      if (p >= end || !std::isdigit((unsigned char)*p)) return false;
      while (p < end && std::isdigit((unsigned char)*p)) ++p;
      if (p < end && *p == '.') {
        ++p;
        if (p >= end || !std::isdigit((unsigned char)*p)) return false;
        while (p < end && std::isdigit((unsigned char)*p)) ++p;
      }
      if (p < end && (*p == 'e' || *p == 'E')) {
        ++p;
        if (p < end && (*p == '+' || *p == '-')) ++p;
        if (p >= end || !std::isdigit((unsigned char)*p)) return false;
        while (p < end && std::isdigit((unsigned char)*p)) ++p;
      }
      return true;
    }
    return false;
  }
};

bool extractAtlasPageFiles(const std::string& json, std::vector<std::string>* outFiles) {
  outFiles->clear();
  JsonScanner s{json.data(), json.data() + json.size()};
  if (!s.consume('{')) return false;
  if (s.consume('}')) return false;

  bool foundPages = false;
  std::string key;
  while (true) {
    if (!s.parseString(&key) || !s.consume(':')) return false;
    if (key == "pages") {
      foundPages = true;
      if (!s.consume('[')) return false;
      if (!s.consume(']')) {
        while (true) {
          if (!s.consume('{')) return false;
          std::string fileName;
          if (!s.consume('}')) {
            std::string subKey;
            while (true) {
              if (!s.parseString(&subKey) || !s.consume(':')) return false;
              if (subKey == "file") {
                if (!s.parseString(&fileName)) return false;
              } else {
                if (!s.skipValue()) return false;
              }
              if (s.consume('}')) break;
              if (!s.consume(',')) return false;
            }
          }
          if (!fileName.empty()) outFiles->push_back(fileName);
          if (s.consume(']')) break;
          if (!s.consume(',')) return false;
        }
      }
    } else {
      if (!s.skipValue()) return false;
    }
    if (s.consume('}')) break;
    if (!s.consume(',')) return false;
  }
  return foundPages && !outFiles->empty();
}

std::string resolvePagePath(const char* jsonPath, const std::string& file) {
  if (file.find(':') != std::string::npos || (!file.empty() && file[0] == '/')) {
    return file;
  }
  if (jsonPath) {
    std::string base(jsonPath);
    size_t slash = base.find_last_of('/');
    size_t colon = base.find_last_of(':');
    size_t split = std::string::npos;
    if (slash != std::string::npos && colon != std::string::npos) {
      split = slash > colon ? slash : colon;
    } else if (slash != std::string::npos) {
      split = slash;
    } else if (colon != std::string::npos) {
      split = colon;
    }
    if (split != std::string::npos) {
      return base.substr(0, split + 1) + file;
    }
  }
  return std::string(VITA_ASSET_DIR) + file;
}

void clearAtlasPages() {
  for (size_t i = 0; i < g_pages.size(); ++i) {
    if (g_pages[i].tex != 0) {
      glDeleteTextures(1, &g_pages[i].tex);
    }
  }
  g_pages.clear();
}

}  // namespace

bool gfx_atlas_load(const char* jsonPath, std::string* outJson) {
  clearAtlasPages();

  std::string rawJson;
  if (!readWholeFile(jsonPath, &rawJson)) {
    std::fprintf(stderr, "[gfx_atlas] falha ao ler %s\n", jsonPath ? jsonPath : "(null)");
    return false;
  }

  std::vector<std::string> files;
  if (!extractAtlasPageFiles(rawJson, &files)) {
    std::fprintf(stderr, "[gfx_atlas] campo 'pages' ausente ou invalido em %s\n", jsonPath);
    return false;
  }

  // Garante leitura top-down (linha 0 = topo do PNG) coerente com UVs de OP_SPRITE
  stbi_set_flip_vertically_on_load(0);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);

  for (size_t i = 0; i < files.size(); ++i) {
    std::string imgPath = resolvePagePath(jsonPath, files[i]);
    int w = 0;
    int h = 0;
    int comp = 0;
    unsigned char* pixels = stbi_load(imgPath.c_str(), &w, &h, &comp, 4);
    if (!pixels || w <= 0 || h <= 0) {
      std::fprintf(stderr, "[gfx_atlas] falha ao carregar PNG %s: %s\n",
                   imgPath.c_str(), stbi_failure_reason());
      if (pixels) stbi_image_free(pixels);
      clearAtlasPages();
      return false;
    }

    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    glBindTexture(GL_TEXTURE_2D, 0);

    stbi_image_free(pixels);
    g_pages.push_back(AtlasPage{tex, w, h});
  }

  if (outJson) *outJson = rawJson;
  return true;
}

unsigned gfx_atlas_texture(int page) {
  if (page < 0 || page >= (int)g_pages.size()) return 0;
  return (unsigned)g_pages[(size_t)page].tex;
}

int gfx_atlas_page_w(int page) {
  if (page < 0 || page >= (int)g_pages.size()) return 0;
  return g_pages[(size_t)page].w;
}

int gfx_atlas_page_h(int page) {
  if (page < 0 || page >= (int)g_pages.size()) return 0;
  return g_pages[(size_t)page].h;
}

int gfx_atlas_page_count() {
  return (int)g_pages.size();
}

int gfx_surface_create(int w, int h) {
  if (w <= 0 || h <= 0) return -1;

  // Dimensões sempre pares: o `glViewport` do vitaGL calcula a escala com `width >> 1` e
  // `height >> 1`, então numa FBO de altura ímpar (ex.: atlas da fonte, 9 px) o viewport encolhe
  // 1 px e a rasterização comprime 9 linhas em 8 — a linha do meio some (E vira C, A perde a
  // barra). A linha/coluna extra fica transparente e nunca é amostrada: o JS continua usando o
  // tamanho lógico e as UVs de `OP_DRAW_SURFACE` usam o tamanho real da textura.
  w = (w + 1) & ~1;
  h = (h + 1) & ~1;

  GLuint tex = 0;
  glGenTextures(1, &tex);
  if (tex == 0) return -1;

  glBindTexture(GL_TEXTURE_2D, tex);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
  glBindTexture(GL_TEXTURE_2D, 0);

  // Sem FBO e sem glClear aqui: o vitaGL zera a textura criada com `nullptr` (Canvas 2D começa
  // transparente), e a FBO só é emprestada do pool quando alguém desenha nesta superfície.
  g_surfaces.push_back(OffscreenSurface{tex, w, h});
  return (int)g_surfaces.size();
}

bool gfx_surface_bind(int id) {
  if (id == GFX_MAIN_SURFACE_ID) {
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glViewport(0, GFX_VITA_VIEW_Y, GFX_VITA_VIEW_W, GFX_VITA_VIEW_H);
    return true;
  }
  if (id < 1 || id > (int)g_surfaces.size()) return false;
  const OffscreenSurface& s = g_surfaces[(size_t)(id - 1)];
  if (!acquirePooledFbo(s.tex, s.w, s.h)) return false;
  glViewport(0, 0, s.w, s.h);
  return true;
}

unsigned gfx_surface_texture(int id) {
  if (id < 1 || id > (int)g_surfaces.size()) return 0;
  return (unsigned)g_surfaces[(size_t)(id - 1)].tex;
}

int gfx_surface_w(int id) {
  if (id == GFX_MAIN_SURFACE_ID) return GFX_SCREEN_CANVAS_W;
  if (id < 1 || id > (int)g_surfaces.size()) return 0;
  return g_surfaces[(size_t)(id - 1)].w;
}

int gfx_surface_h(int id) {
  if (id == GFX_MAIN_SURFACE_ID) return GFX_SCREEN_CANVAS_H;
  if (id < 1 || id > (int)g_surfaces.size()) return 0;
  return g_surfaces[(size_t)(id - 1)].h;
}

/** Libera páginas do atlas e FBOs offscreen durante `gfx_shutdown()`. */
void gfx_atlas_shutdown() {
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  for (PooledFbo& p : g_fboPool) {
    if (p.fbo != 0) glDeleteFramebuffers(1, &p.fbo);
    if (p.rbo != 0) glDeleteRenderbuffers(1, &p.rbo);
  }
  g_fboPool.clear();
  for (size_t i = 0; i < g_surfaces.size(); ++i) {
    if (g_surfaces[i].tex != 0) glDeleteTextures(1, &g_surfaces[i].tex);
  }
  g_surfaces.clear();
  clearAtlasPages();
}
