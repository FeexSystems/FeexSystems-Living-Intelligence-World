# Nomad lifecycle event collector image (R9–R10).
# Alpine + curl + jq + openssl + sha256sum + nomad CLI; runs collect.sh.

FROM alpine:3.20

RUN apk add --no-cache curl jq openssl bash coreutils \
 && NOMAD_VERSION=1.8.4 \
 && wget -qO /tmp/nomad.zip \
      "https://releases.hashicorp.com/nomad/${NOMAD_VERSION}/nomad_${NOMAD_VERSION}_linux_amd64.zip" \
 && apk add --no-cache unzip \
 && unzip -o /tmp/nomad.zip -d /usr/local/bin nomad \
 && rm /tmp/nomad.zip \
 && chmod +x /usr/local/bin/nomad

COPY collect.sh /usr/local/bin/collect.sh
RUN chmod +x /usr/local/bin/collect.sh

ENTRYPOINT ["/usr/local/bin/collect.sh"]
