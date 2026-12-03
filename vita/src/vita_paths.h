/**
 * Caminhos padrão de assets, dados graváveis e identificador do aplicativo no PS Vita.
 */

#pragma once

#define VITA_TITLE_ID   "PKQW00001"
#define VITA_ASSET_DIR  "app0:assets/"
#define VITA_DATA_DIR   "ux0:data/pardo-kidd/"
#define VITA_ERROR_LOG  "ux0:data/pardo-kidd/error.log"
#define VITA_BOOT_LOG   "ux0:data/pardo-kidd/boot.log"

void vita_boot_log_reset();
void vita_boot_log(const char* msg);
