#!/usr/bin/env bash
# compile the source reader in the Dockerfile's source-reader stage, if its image could not be pulled.
# usage: bash scripts/compile-source-reader.sh <destination>. it installs a C compiler and the toolchain that the
# crate's rust-toolchain.toml pins, writes the release binary to the destination, and removes the compiler, the
# toolchain, cargo's output and apt's lists in the same step, so they never reach a layer
set -euo pipefail
destination="${1:?usage: bash scripts/compile-source-reader.sh <destination>}"

# rustup-init's version, and the sha256 of its build for this machine
rustup_version=1.29.4
case "$(uname -m)" in
  x86_64)
    rustup_target=x86_64-unknown-linux-gnu
    rustup_sha256=dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13
    ;;
  aarch64)
    rustup_target=aarch64-unknown-linux-gnu
    rustup_sha256=62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125
    ;;
  *)
    echo "compile-source-reader: no rustup-init is pinned for $(uname -m)" >&2
    exit 1
    ;;
esac
echo "compile-source-reader: compiling the source reader, because its image could not be pulled"

# the C compiler that the grammars build with, and curl for rustup-init
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl gcc libc6-dev

# install rustup with no toolchain, then the toolchain and components that the crate's rust-toolchain.toml names
curl --proto '=https' --tlsv1.2 -sSf --retry 3 --max-time 300 -o /tmp/rustup-init \
  "https://static.rust-lang.org/rustup/archive/$rustup_version/$rustup_target/rustup-init"
echo "$rustup_sha256  /tmp/rustup-init" | sha256sum -c -
chmod +x /tmp/rustup-init
/tmp/rustup-init -y --no-modify-path --profile minimal --default-toolchain none

# build the binary from the locked crate in its folder, where rustup reads the toolchain file, and keep only the
# binary. the subshell keeps a relative destination relative to the caller's folder
(
  cd crates/source-reader
  "$HOME/.cargo/bin/rustup" toolchain install --no-self-update
  "$HOME/.cargo/bin/cargo" build --release --locked
)
cp crates/source-reader/target/release/source-reader "$destination"
rm -rf crates/source-reader/target "$HOME/.cargo" "$HOME/.rustup" /tmp/rustup-init
apt-get purge -y --auto-remove curl gcc libc6-dev
rm -rf /var/lib/apt/lists/*
