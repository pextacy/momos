#!/usr/bin/env bash
# Makes the place where Momos tries strangers' repos without Sprites. Needs colima and docker.
# It is a virtual machine of its own: it sees none of your folders, and its containers
# reach the internet but not your computer or your network.
set -euo pipefail
cd "$(dirname "$0")"

colima status --profile momos >/dev/null 2>&1 ||
  colima start --profile momos --cpu 4 --memory 8 --disk 40 --mount none --activate=false

# 192.168.5.2 is your computer's own localhost, seen from inside. The rest are home and office networks.
# These rules are gone when the virtual machine restarts, so run this script again after that.
for range in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  colima ssh --profile momos -- sudo sh -c \
    "iptables -C DOCKER-USER -i docker0 -d $range -j REJECT 2>/dev/null || iptables -I DOCKER-USER -i docker0 -d $range -j REJECT"
  colima ssh --profile momos -- sudo sh -c \
    "iptables -C INPUT -i docker0 -d $range -j REJECT 2>/dev/null || iptables -I INPUT -i docker0 -d $range -j REJECT"
done

# Only this build, which runs nothing of a stranger's, uses the virtual machine's own network.
docker --context colima-momos build --network host -t momos-bench - < Dockerfile
echo "Ready. Start him with: MOMOS_DOCKER=colima-momos npm start"
