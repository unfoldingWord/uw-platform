#!/usr/bin/env bash
set -euo pipefail

tag="$1"
dir="$2"

mapfile -t files < <(find "$dir" -type f \( -name '*.dmg' -o -name '*.app.tar.gz' -o -name '*.msi' -o -name '*.exe' -o -name '*.deb' -o -name '*.AppImage' -o -name '*.rpm' \) | sort)
if [[ ${#files[@]} -eq 0 ]]; then
  echo "::error::No installer was found under $dir."
  exit 1
fi

declare -A wanted=([macOS]='\.(dmg|app\.tar\.gz)$' [Windows]='\.(msi|exe)$' [Linux]='\.(deb|AppImage|rpm)$')
missing=()
for platform in macOS Windows Linux; do
  if ! printf '%s\n' "${files[@]}" | grep -Eq "${wanted[$platform]}"; then
    missing+=("$platform")
  fi
done
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "::error::No installer was found for ${missing[*]}, so the release is left as it is."
  exit 1
fi

notes="The unfoldingWord desktop app for $tag, built from the tagged commit on main, for macOS on Apple silicon, Windows and Linux.

These installers connect to the staging platform: the platform is fixed when the app is built, and this build sets none, so it keeps the staging default.

The installers' file names and the app's own version come from the app's version setting, not from the tag, so they can match an earlier release's.

These installers are not signed, so each one is installed by hand: on macOS, Control-click the app, choose Open, then Open again; on Windows, choose More info, then Run anyway. The app does not update itself; a newer release is downloaded and installed by hand."

if draft="$(gh release view "$tag" --json isDraft --jq .isDraft 2>/dev/null)"; then
  if [[ "$draft" != "true" ]]; then
    echo "::error::Release $tag is already published, so its installers are left as they are."
    exit 1
  fi
  gh release upload "$tag" "${files[@]}" --clobber
  echo "Replaced the installers on the draft release $tag."
else
  gh release create "$tag" --draft --verify-tag --title "$tag" --notes "$notes" "${files[@]}"
  echo "Created the draft release $tag."
fi
