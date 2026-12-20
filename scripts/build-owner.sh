#!/usr/bin/env bash
# Builds "CheckForge Owner": a private APK for the owner's own phone. Every paid feature is on, no ads load,
# and it installs next to the regular CheckForge app (app id com.checkforge.app.owner). Never upload or share it.
set -euo pipefail
cd "$(dirname "$0")/.."
npx cap sync android
echo 'window.CF_EDITION = "owner";' >> android/app/src/main/assets/public/js/config.js
(cd android && ./gradlew --no-daemon -q -PownerEdition=true assembleRelease)
cp android/app/build/outputs/apk/release/app-release.apk "CheckForge-Owner-$(grep -m1 versionName android/app/build.gradle | cut -d'"' -f2).apk"
npx cap sync android >/dev/null   # put the standard web files back
echo "Built $(ls CheckForge-Owner-*.apk | tail -1)"
