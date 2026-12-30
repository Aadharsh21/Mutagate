#!/usr/bin/env bash
# Downloads the five projects at the exact commits the trial used. They are not part of this folder:
# check each licence before copying any of their code (jamieiles/uart is GPLv2).
set -euo pipefail
mkdir -p designs && cd designs
get() { # folder, repository, commit
  [ -d "$1/.git" ] || git clone -q "https://github.com/$2.git" "$1"
  git -C "$1" checkout -q "$3"
}
get jamieiles_uart jamieiles/uart b7a32ae8afde3e3036b5ae465060c4c5573ee7f8
get nandland_spi-master nandland/spi-master 1ab581969f8ea2f794072a144b55cd74e5a54f34
get ben-marshall_uart ben-marshall/uart 5fd2db850a41b65aa34f3a31c663fc8704c7abd8
get freecores_i2c freecores/i2c 3b067f00ccced753b0502024766a51f58f3e04bc
get secworks_siphash secworks/siphash 5e83b2914a53c53b5bf82b2e637a17f1669a4075
echo "designs ready"
