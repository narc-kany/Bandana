#!/usr/bin/env bash
# Prints the bandana badge for Claude Code's status line, from the files the hooks leave in its folder.
state=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.bandana

# "hideStatus": BANDANA_HIDE_STATUS wins; else the file the session-start hook leaves.
if [ -n "${BANDANA_HIDE_STATUS+x}" ]; then
    case "$(printf '%s' "$BANDANA_HIDE_STATUS" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')" in
        ''|0|false|no) ;;
        *) exit 0 ;;
    esac
elif [ -f "$state-hide-status" ]; then
    exit 0
fi

# First line of a file, outer whitespace trimmed; empty when there is no file.
first() {
    local line=""
    [ -f "$1" ] && IFS= read -r line < "$1" 2>/dev/null
    line="${line#"${line%%[![:space:]]*}"}"
    printf '%s' "${line%"${line##*[![:space:]]}"}"
}

# Session persona ("barbarian" or "barbarian:berserker"); "off" or anything
# outside the id charset shows nothing.
persona=$(first "$state-persona")
case "$persona" in off|*[!a-z0-9:-]*) persona="" ;; esac
persona=$(printf '%s' "$persona" | tr '[:lower:]' '[:upper:]')

# Memory: "mem:off", or "recap:dN" for the session named on stdin.
status=""
line=$(first "$state-mem-status")
if [ "$line" = "mem:off" ]; then
    status="$line"
elif [[ "$line" =~ ^([A-Za-z0-9_.-]+)\ (recap:d[0-9]{1,2})$ ]] && [ ! -t 0 ]; then
    session="${BASH_REMATCH[1]}"
    depth="${BASH_REMATCH[2]}"
    input=""
    IFS= read -r -t 1 -d '' input
    [[ "$input" =~ \"session_id\"[[:space:]]*:[[:space:]]*\"([^\"]*)\" ]] && [ "${BASH_REMATCH[1]}" = "$session" ] && status="$depth"
fi

mode=""
on=""
if [ -f "$state-active" ]; then
    on=1
    mode=$(first "$state-active")
    # Anything unknown reads as the plain badge: a damaged file never reaches the terminal.
    case "$mode" in off|lite|full|ultra) ;; *) mode="" ;; esac
fi

[ -n "$on" ] || [ -n "$persona" ] || [ -n "$status" ] || exit 0

badge=""
if [ -n "$on" ]; then
    badge=BANDANA
    case "$mode" in off|lite|ultra) badge="BANDANA:$(printf '%s' "$mode" | tr '[:lower:]' '[:upper:]')" ;; esac
fi
[ -n "$persona" ] && badge="${badge:+$badge + }$persona"
[ -n "$status" ] && badge="${badge:+$badge }$status"
# Sage green, and terracotta for ultra. The level is also in the text, for anyone who cannot tell them apart.
tint=108
if [ "$mode" = ultra ]; then tint=173; fi
printf '\033[38;5;%dm[%s]\033[0m' "$tint" "$badge"
