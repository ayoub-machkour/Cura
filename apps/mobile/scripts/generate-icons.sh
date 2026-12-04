#!/bin/sh
# Génère les PNG de l'application à partir des SVG de assets/brand (rendu librsvg, dans Docker).
set -eu
cd "$(dirname "$0")/../assets"
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/a" -w /a alpine:3.22 sh -eu -c '
  apk add --no-cache rsvg-convert >/dev/null
  rsvg-convert -w 1024 -h 1024 brand/icon.svg -o icon.png
  rsvg-convert -w 1024 -h 1024 brand/adaptive-foreground.svg -o android-icon-foreground.png
  rsvg-convert -w 1024 -h 1024 brand/adaptive-foreground.svg -o android-icon-monochrome.png
  rsvg-convert -w 1024 -h 1024 brand/splash.svg -o splash-icon.png
  rsvg-convert -w 512 -h 512 brand/logo.svg -o brand/logo.png
  rsvg-convert -w 48 -h 48 brand/logo.svg -o favicon.png
'
echo "Icônes générées dans $(pwd)"
