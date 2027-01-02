#!/usr/bin/env bash
# Installs the Ubuntu packages a Playwright browser needs, on a CI runner.
#   scripts/install-browser-deps.sh <chromium|firefox|webkit>
#
# It takes under a minute, but Azure's Ubuntu mirror sometimes serves a runner
# at 100 kB/s, and WebKit's 221 MB then outlast the job. So a try that takes
# too long is stopped, and the next one uses Ubuntu's own servers. apt keeps
# what it has downloaded.
set -euo pipefail
cd "$(dirname "$0")/.."

browser=$1
seconds=${TRY_SECONDS:-150}

for try in 1 2 3; do
  # Root owns apt, so only root can stop it.
  if sudo env "PATH=$PATH" timeout --kill-after=10 "$seconds" node_modules/.bin/playwright install-deps "$browser"; then
    exit 0
  fi
  echo "::warning::Try $try to install $browser's system packages failed or took over $seconds seconds."
  sudo sed -i '/azure/d' /etc/apt/apt-mirrors.txt
  # Finishes any package the stop interrupted, once dpkg lets go of its lock.
  for _ in {1..12}; do
    sudo dpkg --configure -a && break
    sleep 5
  done
done

echo "::error::Could not install $browser's system packages in 3 tries. Ubuntu's package servers are probably slow or down: run this job again later."
exit 1
