# The whole of Brownie in one small image: a single program with the web app
# built in.
#
#   docker build -t brownie .
#   docker run -p 8080:8080 -v brownie:/data brownie

FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN npm ci --ignore-scripts
COPY web/ ./
# Downloads Java and Python, unless web/static already has them.
RUN npm run runtime && npm run python
# Shown in the app, such as v1.2.0.
ARG BROWNIE_VERSION=
RUN BROWNIE_VERSION=$BROWNIE_VERSION npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS server
ARG TARGETOS TARGETARCH
WORKDIR /src/server
COPY server/ ./
COPY --from=web /src/web/build/ ./www/
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /brownie .
RUN mkdir /data

FROM scratch
COPY LICENSE /
# Whose certificates to trust, for connections to the school's IServ.
COPY --from=server /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=server /brownie /brownie
COPY --from=server --chown=65534:65534 /data /data
USER 65534:65534
ENV BROWNIE_DATA=/data
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/brownie"]
