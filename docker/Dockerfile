# The trial machine for a Momos without Sprites. See "Try him with Docker" in the README.
# A stranger's computer: the usual languages, and nothing of yours.
FROM node:24-trixie
RUN apt-get update && apt-get install -y --no-install-recommends \
      sudo procps lsof python3-pip python3-venv golang ruby-full jq unzip \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/bash --uid 1500 sprite \
    && echo "sprite ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/sprite
USER sprite
WORKDIR /home/sprite
CMD ["sleep", "infinity"]
