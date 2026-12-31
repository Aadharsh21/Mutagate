#!/usr/bin/env bash
# Downloads the held-out projects at the commits used. Their code is not part of this folder.
set -euo pipefail
cd "$(dirname "$0")"
node -e '
for (const s of ["a", "b", "c", "d"]) for (const d of JSON.parse(require("fs").readFileSync(`heldout-${s}.json`, "utf8")))
  console.log(d.repo, d.repo.replace("_", "/"), d.commit);' |
while read -r dir repo commit; do
  [ -e "../designs/$dir" ] || git clone -q "https://github.com/$repo.git" "../designs/$dir"
  git -C "../designs/$dir" checkout -q "$commit"
done
echo "held-out projects ready"
