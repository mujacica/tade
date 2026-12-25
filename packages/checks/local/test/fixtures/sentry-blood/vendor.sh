#!/bin/sh
set -eu
out=${SENTRY_BLOOD_TOOLCHAIN:?}
mkdir -p "$out"
printf '#!/bin/sh\necho "blood $*: ok"\n' > "$out/blood"
chmod +x "$out/blood"
echo built >> "$GITHUB_WORKSPACE/built.log"
