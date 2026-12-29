// SPDX-License-Identifier: Apache-2.0
#include <stdint.h>
#include <stddef.h>

uint8_t *lumasync_reserve(size_t size);
size_t lumasync_run(void);
const uint8_t *lumasync_output(void);
