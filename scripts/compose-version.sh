#!/usr/bin/env bash

compose_version_supported() {
  local version="$1"
  [[ "$version" =~ ^v?([0-9]+)\.([0-9]+)\.[0-9]+ ]] || return 1

  local major="${BASH_REMATCH[1]}"
  local minor="${BASH_REMATCH[2]}"
  ((major > 2 || (major == 2 && minor >= 28)))
}
