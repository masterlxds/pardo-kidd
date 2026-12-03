/**
 * Interface contratual de carregamento de páginas do atlas PNG e gerenciamento de FBOs offscreen.
 * Implementado por `vita/src/gfx_atlas.cpp` (VITA-GFX).
 */

#pragma once

#include <string>

/**
 * Lê `jsonPath` (ex.: `app0:assets/atlas.json`), carrega todas as páginas PNG referenciadas
 * em texturas OpenGL (`GL_NEAREST`, `GL_CLAMP_TO_EDGE`) e devolve o JSON bruto em `outJson`.
 */
bool gfx_atlas_load(const char* jsonPath, std::string* outJson);

/** Retorna o handle GLuint da textura da página `page` (ou 0 se inválida). */
unsigned gfx_atlas_texture(int page);

/** Largura em texels da página `page` (ou 0). */
int gfx_atlas_page_w(int page);

/** Altura em texels da página `page` (ou 0). */
int gfx_atlas_page_h(int page);

/** Quantidade de páginas carregadas no atlas. */
int gfx_atlas_page_count();

/** Cria um FBO offscreen `w × h` e retorna seu `surfaceId > 0` (ou <= 0 em erro). */
int gfx_surface_create(int w, int h);

/** Associa o FBO `id` (ou `0` para a tela principal) como alvo de renderização. */
bool gfx_surface_bind(int id);

/** Retorna a textura GLuint associada ao FBO `id > 0` (ou 0). */
unsigned gfx_surface_texture(int id);

/** Largura da superfície `id` (`640` para `id == 0`). */
int gfx_surface_w(int id);

/** Altura da superfície `id` (`360` para `id == 0`). */
int gfx_surface_h(int id);
