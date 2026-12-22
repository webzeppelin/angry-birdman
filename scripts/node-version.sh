#!/usr/bin/env bash

node_version_supported() {
  local version="$1"
  local pattern='^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'
  [[ "$version" =~ $pattern ]] || return 1
  local major="${BASH_REMATCH[1]}" minor="${BASH_REMATCH[2]}" patch="${BASH_REMATCH[3]}"
  (( ${#major} > 2 )) && return 0
  (( major > 26 )) && return 0
  (( major == 26 )) || return 1
  (( ${#minor} > 2 )) && return 0
  (( minor > 15 )) && return 0
  (( minor == 15 )) && [[ "$patch" != 0 ]]
}

check_node_version() {
  local version
  if ! command -v node >/dev/null 2>&1 || ! version="$(node --version)"; then
    printf 'Node.js 26.15.1 or later is required; Node.js was not found or could not run.\n' >&2
    return 1
  fi
  if ! node_version_supported "$version"; then
    printf 'Node.js 26.15.1 or later is required (found: %s).\n' "$version" >&2
    return 1
  fi
}
