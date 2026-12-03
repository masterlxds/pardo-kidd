cmake_minimum_required(VERSION 3.16)

if(NOT DEFINED ENV{VITASDK})
  message(FATAL_ERROR "Variável de ambiente VITASDK não definida. Instale o VitaSDK ou rode via `npm run vpk:docker`.")
endif()

if(NOT DEFINED CMAKE_TOOLCHAIN_FILE)
  set(CMAKE_TOOLCHAIN_FILE "$ENV{VITASDK}/share/vita.toolchain.cmake" CACHE PATH "VitaSDK toolchain")
endif()

include("$ENV{VITASDK}/share/vita.cmake" REQUIRED)

project(pardo-kidd C CXX)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Tipo de build (Release por padrão para desempenho no PS Vita)" FORCE)
endif()

# Otimizações agressivas para ARM Cortex-A9 + NEON do PS Vita em Release (QuickJS, NanoVG, SoLoud e host).
add_compile_options(
  $<$<CONFIG:Release>:-O3>
  $<$<CONFIG:Release>:-DNDEBUG>
  $<$<CONFIG:Release>:-mtune=cortex-a9>
  $<$<CONFIG:Release>:-mfpu=neon>
)

set(VITA_APP_NAME "Pardo Kidd")
set(VITA_TITLEID  "PKQW00001")
set(VITA_VERSION  "01.00")

# quickjs-ng exige -std=gnu11 (C11 com extensões GNU).
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS ON)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(TP_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party")

# ── Biblioteca estática quickjs-ng ────────────────────────────────────────────
add_library(quickjs STATIC
  "${TP_DIR}/quickjs/cutils.c"
  "${TP_DIR}/quickjs/libregexp.c"
  "${TP_DIR}/quickjs/libunicode.c"
  "${TP_DIR}/quickjs/quickjs.c"
  "${TP_DIR}/quickjs/xsum.c"
)
target_compile_definitions(quickjs PRIVATE _GNU_SOURCE)
target_include_directories(quickjs PUBLIC
  "${TP_DIR}/quickjs"
)

# ── Biblioteca estática NanoVG ────────────────────────────────────────────────
add_library(nanovg STATIC
  "${TP_DIR}/nanovg/src/nanovg.c"
)
target_include_directories(nanovg PUBLIC
  "${TP_DIR}/nanovg/src"
)

# ── Biblioteca estática SoLoud (backend PS Vita homebrew) ─────────────────────
file(GLOB SOLOUD_CORE_SOURCES CONFIGURE_DEPENDS
  "${TP_DIR}/soloud/src/core/*.cpp"
)
file(GLOB SOLOUD_WAV_CPP_SOURCES CONFIGURE_DEPENDS
  "${TP_DIR}/soloud/src/audiosource/wav/*.cpp"
)
file(GLOB SOLOUD_WAV_C_SOURCES CONFIGURE_DEPENDS
  "${TP_DIR}/soloud/src/audiosource/wav/*.c"
)
add_library(soloud STATIC
  ${SOLOUD_CORE_SOURCES}
  ${SOLOUD_WAV_CPP_SOURCES}
  ${SOLOUD_WAV_C_SOURCES}
  "${TP_DIR}/soloud/src/backend/vita_homebrew/soloud_vita_homebrew.cpp"
)
target_compile_definitions(soloud PRIVATE WITH_VITA_HOMEBREW)
target_include_directories(soloud PUBLIC
  "${TP_DIR}/soloud/include"
)

# ── Executável principal ──────────────────────────────────────────────────────
file(GLOB APP_SOURCES CONFIGURE_DEPENDS
  "${CMAKE_CURRENT_SOURCE_DIR}/src/*.cpp"
)

add_executable(${PROJECT_NAME} ${APP_SOURCES})

target_include_directories(${PROJECT_NAME} PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/src"
  "${TP_DIR}/quickjs"
  "${TP_DIR}/nanovg/src"
  "${TP_DIR}/soloud/include"
  "${TP_DIR}/stb"
)

target_link_libraries(${PROJECT_NAME}
  quickjs
  nanovg
  soloud
  vitaGL
  vitashark
  SceShaccCgExt
  mathneon
  taihen_stub
  SceShaccCg_stub
  SceKernelDmacMgr_stub
  SceGxm_stub
  SceDisplay_stub
  SceCtrl_stub
  SceTouch_stub
  SceAudio_stub
  ScePower_stub
  SceAppMgr_stub
  SceAppUtil_stub
  SceSysmodule_stub
  SceCommonDialog_stub
  SceIofilemgr_stub
  SceProcessmgr_stub
  m
  z
  pthread
)

# ── Empacotamento SELF + VPK ──────────────────────────────────────────────────
set(VPK_FILE_ARGS "")

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/sce_sys")
  file(GLOB_RECURSE SCE_SYS_FILES CONFIGURE_DEPENDS RELATIVE "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/sce_sys/*"
  )
  foreach(rel_file ${SCE_SYS_FILES})
    if(NOT IS_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/${rel_file}")
      list(APPEND VPK_FILE_ARGS FILE "${CMAKE_CURRENT_SOURCE_DIR}/${rel_file}" "${rel_file}")
    endif()
  endforeach()
endif()

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/assets")
  file(GLOB_RECURSE ASSET_FILES CONFIGURE_DEPENDS RELATIVE "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/assets/*"
  )
  foreach(rel_file ${ASSET_FILES})
    if(NOT IS_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/${rel_file}")
      list(APPEND VPK_FILE_ARGS FILE "${CMAKE_CURRENT_SOURCE_DIR}/${rel_file}" "${rel_file}")
    endif()
  endforeach()
endif()

vita_create_self(pardo-kidd.self ${PROJECT_NAME} UNSAFE)
vita_create_vpk(pardo-kidd.vpk ${VITA_TITLEID} pardo-kidd.self
  VERSION ${VITA_VERSION}
  NAME ${VITA_APP_NAME}
  ${VPK_FILE_ARGS}
)
