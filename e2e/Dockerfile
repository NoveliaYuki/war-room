FROM golang:1.26-bookworm AS go-runtime
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download

# Rebuild the Go linters with patched Go standard-library security fixes.
FROM golang:1.27.2-bookworm AS go-linters
RUN GOBIN=/out go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.14.0 \
    && GOBIN=/out go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12

FROM mcr.microsoft.com/playwright:v1.64.0-noble
# nginx only checks the configuration (`nginx -t`); the packaged version is not pinned because Ubuntu removes old ones.
# hadolint ignore=DL3008
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade --yes \
    && DEBIAN_FRONTEND=noninteractive apt-get install --yes --no-install-recommends nginx-light \
    && apt-get remove --yes libass9 libsrt1.5-gnutls \
    && rm -rf /var/lib/apt/lists/*

# Lint tools that are not npm packages. Every download is checked against a pinned SHA-256 before it is used, and
# nothing is downloaded when the tests run. yamllint and its two dependencies are unpacked wheels, so pip is not needed.
ARG TARGETARCH
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
WORKDIR /tmp/lint-tools
RUN set -eu; \
    case "${TARGETARCH}" in \
      amd64) \
        shellcheck_arch=x86_64; shellcheck_sha=8c3be12b05d5c177a04c29e3c78ce89ac86f1595681cab149b65b97c4e227198; \
        hadolint_arch=x86_64; hadolint_sha=56de6d5e5ec427e17b74fa48d51271c7fc0d61244bf5c90e828aab8362d55010; \
        pyyaml_wheel=pyyaml-6.0.3-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.manylinux_2_28_x86_64.whl; \
        pyyaml_path=8b/9d/b3589d3877982d4f2329302ef98a8026e7f4443c765c46cfecc8858c6b4b; \
        pyyaml_sha=ba1cc08a7ccde2d2ec775841541641e4548226580ab850948cbfda66a1befcdc ;; \
      arm64) \
        shellcheck_arch=aarch64; shellcheck_sha=12b331c1d2db6b9eb13cfca64306b1b157a86eb69db83023e261eaa7e7c14588; \
        hadolint_arch=arm64; hadolint_sha=5798551bf19f33951881f15eb238f90aef023f11e7ec7e9f4c37961cb87c5df6; \
        pyyaml_wheel=pyyaml-6.0.3-cp312-cp312-manylinux2014_aarch64.manylinux_2_17_aarch64.manylinux_2_28_aarch64.whl; \
        pyyaml_path=ed/23/7a778b6bd0b9a8039df8b1b1d80e2e2ad78aa04171592c8a5c43a56a6af4; \
        pyyaml_sha=9149cad251584d5fb4981be1ecde53a1ca46c891a79788c0df828d2f166bda28 ;; \
      *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    pypi=https://files.pythonhosted.org/packages; \
    mkdir /opt/yamllint; \
    curl -fsSLO "https://github.com/koalaman/shellcheck/releases/download/v0.11.0/shellcheck-v0.11.0.linux.${shellcheck_arch}.tar.xz"; \
    curl -fsSLo hadolint "https://github.com/hadolint/hadolint/releases/download/v2.12.0/hadolint-Linux-${hadolint_arch}"; \
    curl -fsSLO "${pypi}/05/92/aed08e68de6e6a3d7c2328ce7388072cd6affc26e2917197430b646aed02/yamllint-1.38.0-py3-none-any.whl"; \
    curl -fsSLO "${pypi}/f1/d9/7fb5aa316bc299258e68c73ba3bddbc499654a07f151cba08f6153988714/pathspec-1.1.1-py3-none-any.whl"; \
    curl -fsSLO "${pypi}/${pyyaml_path}/${pyyaml_wheel}"; \
    { \
      echo "${shellcheck_sha}  shellcheck-v0.11.0.linux.${shellcheck_arch}.tar.xz"; \
      echo "${hadolint_sha}  hadolint"; \
      echo "fc394a5b3be980a4062607b8fdddc0843f4fa394152b6da21722f5d59013c220  yamllint-1.38.0-py3-none-any.whl"; \
      echo "a00ce642f577bf7f473932318056212bc4f8bfdf53128c78bbd5af0b9b20b189  pathspec-1.1.1-py3-none-any.whl"; \
      echo "${pyyaml_sha}  ${pyyaml_wheel}"; \
    } | sha256sum --check --strict; \
    python3 -m tarfile -e "shellcheck-v0.11.0.linux.${shellcheck_arch}.tar.xz" .; \
    install -m 0755 shellcheck-v0.11.0/shellcheck /usr/local/bin/shellcheck; \
    install -m 0755 hadolint /usr/local/bin/hadolint; \
    for wheel in *.whl; do python3 -m zipfile -e "${wheel}" /opt/yamllint; done; \
    printf '#!/bin/sh\nPYTHONPATH=/opt/yamllint exec python3 -m yamllint "$@"\n' > /usr/local/bin/yamllint; \
    chmod 0755 /usr/local/bin/yamllint; \
    rm -rf /tmp/lint-tools

COPY --from=go-runtime /usr/local/go /usr/local/go
COPY --from=go-runtime /go/pkg/mod /go/pkg/mod
COPY --from=go-linters /out/golangci-lint /out/actionlint /usr/bin/
ENV PATH="/usr/local/go/bin:${PATH}" GOCACHE=/tmp/go-cache CI=true

WORKDIR /workspace
COPY package.json ./
COPY VERSION README.md ./
COPY frontend/package.json frontend/package-lock.json ./frontend/
COPY e2e/go.mod ./e2e/
RUN npm ci --prefix frontend && go -C e2e mod download
RUN go run github.com/mxschmitt/playwright-go/cmd/playwright@v0.6201.1 install chromium

COPY backend ./backend
COPY frontend ./frontend
COPY e2e ./e2e
COPY scripts ./scripts
COPY security ./security
COPY go.work ./
COPY .prettierrc.json .prettierignore .yamllint.yml ./
COPY .github ./.github
COPY .agents ./.agents
COPY docs ./docs
COPY docker-compose.yml AGENTS.md CLAUDE.md ./

CMD ["npm", "test"]
