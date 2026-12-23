# The toolchain for linux-x64. The image has the architecture of the machine it runs on (arm64 on Apple Silicon, amd64 in
# CI) and always compiles for x86_64. Ubuntu 22.04 is the CI image's base, so its glibc is new enough for the result.
FROM node:26.14.0-bookworm-slim AS node

FROM ubuntu:22.04
RUN apt-get update \
 && cross="$([ "$(dpkg --print-architecture)" = amd64 ] || echo gcc-x86-64-linux-gnu g++-x86-64-linux-gnu)" \
 && apt-get install -y --no-install-recommends ca-certificates curl build-essential cmake git $cross \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --no-modify-path --default-toolchain none
ENV CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=x86_64-linux-gnu-gcc \
    CC_x86_64_unknown_linux_gnu=x86_64-linux-gnu-gcc \
    CXX_x86_64_unknown_linux_gnu=x86_64-linux-gnu-g++ \
    AR_x86_64_unknown_linux_gnu=x86_64-linux-gnu-ar
