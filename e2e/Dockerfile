FROM golang:1.26-bookworm AS go-runtime
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download

# Rebuild the linter with patched Go standard-library security fixes.
FROM golang:1.27.2-bookworm AS golangci
RUN GOBIN=/out go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.14.0

FROM mcr.microsoft.com/playwright:v1.64.0-noble
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade --yes \
    && apt-get remove --yes libass9 libsrt1.5-gnutls \
    && rm -rf /var/lib/apt/lists/*
COPY --from=go-runtime /usr/local/go /usr/local/go
COPY --from=go-runtime /go/pkg/mod /go/pkg/mod
COPY --from=golangci /out/golangci-lint /usr/bin/golangci-lint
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
COPY go.work ./
COPY .prettierrc.json .prettierignore ./
COPY .github ./.github
COPY .agents ./.agents
COPY docs ./docs
COPY docker-compose.yml AGENTS.md CLAUDE.md ./

CMD ["npm", "test"]
