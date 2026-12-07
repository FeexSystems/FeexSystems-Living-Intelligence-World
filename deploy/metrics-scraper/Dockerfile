# FeexSystems metrics scraper image (R29–R32).
#
# Combines curl (fetch) + promtool (TSDB ingest) in one minimal image.
# promtool is copied from the official prom/prometheus image (static Go
# binary — runs fine on Alpine) so we don't depend on Alpine packaging.

FROM prom/prometheus:v2.54.1 AS promtool

FROM alpine:3.20

RUN apk add --no-cache curl

COPY --from=promtool /bin/promtool /usr/local/bin/promtool
COPY scrape.sh /usr/local/bin/scrape.sh
RUN chmod +x /usr/local/bin/scrape.sh

ENTRYPOINT ["/usr/local/bin/scrape.sh"]
