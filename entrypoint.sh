#!/bin/sh
set -e

# CARTO basemap API key (free: https://carto.com/basemaps/apikey). CARTO's
# basemap terms forbid server-side proxying/caching of their tiles and
# require every deployment to use its own key, so this is NOT rendered into
# nginx — it goes into config.js and the browser fetches CARTO tiles straight
# from their CDN with `?key=`. Empty = the Dark/Voyager basemaps are hidden
# from the pickers and the app falls back to OpenStreetMap. Restricted to
# URL-safe token characters since it lands in a JS string literal and a URL.
if [ -n "${EXPLORE_API_KEY:-}" ] && [ -n "$(printf '%s' "$EXPLORE_API_KEY" | tr -d 'A-Za-z0-9_.~-')" ]; then
    echo "[ERROR] EXPLORE_API_KEY may only contain letters, digits, '_', '.', '~' and '-'"
    exit 1
fi
if [ -n "$CARTO_API_KEY" ] && [ -n "$(printf '%s' "$CARTO_API_KEY" | tr -d 'A-Za-z0-9_.~-')" ]; then
    echo "[ERROR] CARTO_API_KEY may only contain letters, digits, '_', '.', '~' and '-'"
    exit 1
fi

# ---------------------------------------------------------------------------
# Version and outbound identity. /VERSION is written at image build time from
# the repo-root VERSION file (plus "+<build>" metadata for non-release builds)
# and is the ONLY place a version number lives at runtime: the nginx
# User-Agent for adsb.im / tile providers, the tile pre-cache fetcher and
# config.js (shown in the settings panel) all read it from here.
# ROUTE_API_CONTACT is the operator's contact adsb.im asks callers to send;
# it is never defaulted to the project author's address. Route lookups are
# OFF without a real one (issue #16): unset, or still an example value,
# and /routeset answers 404 and the frontend never asks.
# ---------------------------------------------------------------------------
# A real contact: an email or a site, and not a placeholder from the examples.
_real_contact() {
    case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
        ''|*example.com*|*example.org*|*example.net*|*change-me*|*changeme*|*your-email*|*youremail*) return 1 ;;
        *@*.*|*.*) return 0 ;;
        *) return 1 ;;
    esac
}
ADSB3D_VERSION=$(tr -d '[:space:]' < /VERSION 2>/dev/null || true)
: "${ADSB3D_VERSION:=0.0.0+unknown}"
ROUTE_API_CONTACT=$(printf '%s' "${ROUTE_API_CONTACT:-}" | tr -d '"\\\n\r;()')
if _real_contact "$ROUTE_API_CONTACT"; then
    ADSB3D_USER_AGENT="adsb-3d/${ADSB3D_VERSION} (+https://github.com/hook-365/adsb-3d; ${ROUTE_API_CONTACT})"
    ROUTES_ENABLED_JS="true"
    ROUTES_DISABLED_DIRECTIVE=""
else
    ADSB3D_USER_AGENT="adsb-3d/${ADSB3D_VERSION} (+https://github.com/hook-365/adsb-3d)"
    ROUTES_ENABLED_JS="false"
    ROUTES_DISABLED_DIRECTIVE="return 404;"
    if [ -n "$ROUTE_API_CONTACT" ]; then
        echo "[WARN] ROUTE_API_CONTACT is still an example value or is not an email or site. Route lookups (origin / destination) are OFF."
    else
        echo "[WARN] ROUTE_API_CONTACT is not set. Route lookups (origin / destination) are OFF."
    fi
    echo "[WARN] Set ROUTE_API_CONTACT to your email to turn them on: adsb.im, which answers them, asks every install to say who runs it."
fi
export ADSB3D_VERSION ADSB3D_USER_AGENT ROUTES_ENABLED_JS ROUTES_DISABLED_DIRECTIVE
echo "[version] adsb-3d ${ADSB3D_VERSION} — User-Agent: ${ADSB3D_USER_AGENT}"

# =============================================================================
# Map Tile Pre-caching Function (runs in background)
# =============================================================================
precache_tiles() {
    CACHE_DIR="/tiles"
    # Older images pre-cached CARTO tiles here. CARTO's basemap terms forbid
    # server-side caching, so purge any leftovers on every boot (idempotent;
    # the nginx proxy blocks for these providers are gone too).
    for legacy in dark carto_voyager carto_light; do
        if [ -d "$CACHE_DIR/$legacy" ]; then
            echo "[tile-cache] removing legacy CARTO cache $CACHE_DIR/$legacy (not permitted by CARTO's terms)"
            rm -rf "$CACHE_DIR/$legacy"
        fi
    done
    ZOOM=${MAP_ZOOM:-8}
    GRID_SIZE=${MAP_GRID_SIZE:-21}
    HALF_GRID=$((GRID_SIZE / 2))

    # Calculate center tile from lat/lon
    LAT=${LATITUDE:-45.0000}
    LON=${LONGITUDE:--90.0000}

    # Tile calculation (Mercator projection)
    N=$(echo "2^$ZOOM" | bc)
    CENTER_X=$(echo "($LON + 180) / 360 * $N" | bc)
    # Y calculation requires more complex math
    LAT_RAD=$(echo "$LAT * 3.14159265359 / 180" | bc -l)
    CENTER_Y=$(echo "(1 - l(s($LAT_RAD) + 1/c($LAT_RAD)) / 3.14159265359) / 2 * $N" | bc -l | cut -d. -f1)

    echo "[tile-cache] Starting background tile pre-cache..."
    echo "[tile-cache] Location: $LAT, $LON -> Tile center: $CENTER_X, $CENTER_Y (zoom $ZOOM)"
    echo "[tile-cache] Grid: ${GRID_SIZE}x${GRID_SIZE} tiles per provider"

    # Define tile providers (name|url_template)
    # URL uses {z}/{y}/{x} placeholders - note ESRI uses y/x order!
    # CARTO (Dark / Voyager) is deliberately absent: their basemap terms
    # prohibit server-side caching, so the browser fetches those directly.
    PROVIDERS="
hillshade|https://services.arcgisonline.com/arcgis/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}
topo|https://a.tile.opentopomap.org/{z}/{x}/{y}.png
satellite|https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}
osm|https://a.tile.openstreetmap.org/{z}/{x}/{y}.png
terrain_rgb|https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png
"

    TOTAL_TILES=$((GRID_SIZE * GRID_SIZE * 5))
    CACHED=0
    SKIPPED=0
    FAILED=0

    echo "$PROVIDERS" | while IFS='|' read -r NAME URL_TEMPLATE; do
        [ -z "$NAME" ] && continue

        PROVIDER_DIR="$CACHE_DIR/$NAME/$ZOOM"
        mkdir -p "$PROVIDER_DIR"

        # Loop through grid
        DY=-$HALF_GRID
        while [ $DY -le $HALF_GRID ]; do
            DX=-$HALF_GRID
            while [ $DX -le $HALF_GRID ]; do
                TILE_X=$((CENTER_X + DX))
                TILE_Y=$((CENTER_Y + DY))

                # Ensure positive tile coordinates
                [ $TILE_X -lt 0 ] && TILE_X=$((TILE_X + N))
                [ $TILE_Y -lt 0 ] && TILE_Y=$((TILE_Y + N))

                TILE_DIR="$PROVIDER_DIR/$TILE_Y"
                TILE_FILE="$TILE_DIR/$TILE_X"

                # Skip if already cached
                if [ -f "$TILE_FILE" ]; then
                    SKIPPED=$((SKIPPED + 1))
                else
                    mkdir -p "$TILE_DIR"

                    # Build URL from template
                    URL=$(echo "$URL_TEMPLATE" | sed "s/{z}/$ZOOM/g" | sed "s/{x}/$TILE_X/g" | sed "s/{y}/$TILE_Y/g")

                    # Download tile (silent, with timeout)
                    if wget -q -T 10 --user-agent="$ADSB3D_USER_AGENT (tile pre-cache)" -O "$TILE_FILE" "$URL" 2>/dev/null; then
                        CACHED=$((CACHED + 1))
                    else
                        rm -f "$TILE_FILE"
                        FAILED=$((FAILED + 1))
                    fi

                    # Small delay to be nice to tile servers
                    sleep 0.05
                fi

                DX=$((DX + 1))
            done
            DY=$((DY + 1))
        done

        echo "[tile-cache] $NAME: done"
    done

    echo "[tile-cache] Complete! Cached: $CACHED, Skipped: $SKIPPED, Failed: $FAILED"
}

# =============================================================================
# Validation / escaping helpers
# =============================================================================
# Environment values are rendered into config.js (JavaScript) and nginx
# config. Numbers and enums are validated and free text is escaped, so a
# malformed — or hostile — value can't break (or script) the served page.
_validate_number() {
    local varname="$1"
    local val="$2"
    if ! echo "$val" | grep -qE '^-?[0-9]+(\.[0-9]+)?$'; then
        echo "[ERROR] ${varname} must be a number, got: '${val}'"
        exit 1
    fi
}

_is_number() {
    echo "$1" | grep -qE '^-?[0-9]+(\.[0-9]+)?$'
}

# Normalize a boolean-ish env value to a literal true/false for JS.
_bool() {
    case "$1" in
        true|TRUE|True) echo "true" ;;
        *) echo "false" ;;
    esac
}

# Escape for a JS single-quoted string: backslashes first, then quotes;
# strip CR/LF (a newline would terminate the string literal).
_js_escape() {
    printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e "s/'/\\\\'/g" | tr -d '\n\r'
}

_validate_feeds_config() {
    if ! echo "$1" | jq empty 2>/dev/null; then
        echo "[ERROR] FEEDS_CONFIG is not valid JSON — refusing to embed it in config.js"
        echo "[ERROR] FEEDS_CONFIG value: $1"
        exit 1
    fi
}

# Validate user-supplied FEEDS_CONFIG before the FEEDN_* synthesis below.
# Synthesized config is re-validated after it is built.
if [ -n "${FEEDS_CONFIG:-}" ] && [ "${FEEDS_CONFIG}" != "null" ]; then
    _validate_feeds_config "${FEEDS_CONFIG}"
fi

# =============================================================================
# Simplified multi-feed config (FEED1_NAME, FEED1_LAT, ... FEED2_NAME, ...)
# =============================================================================
# Friendlier alternative to hand-crafting FEEDS_CONFIG JSON. If any
# FEED1_NAME is set AND FEEDS_CONFIG isn't already provided, we walk
# the FEED1..FEEDN_* environment variables and synthesize FEEDS_CONFIG
# + FEEDN_DATA_HOST/FEEDN_API_HOST + FEED_MODE here. The downstream
# code (window.FEEDS_CONFIG, nginx-block generator) consumes those as
# usual — no changes there.
#
# Per slot:
#   FEED{N}_NAME   - Display name (required; absence ends the loop)
#   FEED{N}_LAT    - Receiver latitude  (required)
#   FEED{N}_LON    - Receiver longitude (required)
#   FEED{N}_ALT    - Receiver altitude in feet (optional, default 0)
#   FEED{N}_URL    - host:port of the remote adsb-3d (required for N>=2;
#                    ignored for N=1, which always uses local services)
#   FEED{N}_COLOR  - Hex badge color (optional)
#   FEED{N}_ACARS  - "true" to enable ACARS for this feed (optional)
# =============================================================================
if [ -n "${FEED1_NAME:-}" ] && [ -z "${FEEDS_CONFIG:-}" ]; then
    echo "[feeds] Building FEEDS_CONFIG from simplified FEEDN_* variables..."
    FEEDS_JSON_PARTS=""
    SLOT=1
    while [ "$SLOT" -le 20 ]; do
        eval "NAME=\${FEED${SLOT}_NAME:-}"
        if [ -z "$NAME" ]; then
            # Feed slots must be numbered contiguously from 1. If a later slot
            # is set, warn — otherwise it would be silently dropped here.
            NEXT=$((SLOT + 1))
            eval "NEXT_NAME=\${FEED${NEXT}_NAME:-}"
            if [ -n "$NEXT_NAME" ]; then
                echo "[feeds] WARNING: FEED${SLOT}_NAME is not set, but FEED${NEXT}_NAME is."
                echo "[feeds] Feed slots must be contiguous — FEED${NEXT} and beyond will be ignored."
            fi
            break
        fi
        eval "LAT=\${FEED${SLOT}_LAT:-}"
        eval "LON=\${FEED${SLOT}_LON:-}"
        eval "ALT=\${FEED${SLOT}_ALT:-0}"
        eval "URL=\${FEED${SLOT}_URL:-}"
        eval "COLOR=\${FEED${SLOT}_COLOR:-#4a9eff}"
        eval "ACARS_ON=\${FEED${SLOT}_ACARS:-}"
        # Slot 1 (local) inherits ENABLE_ACARS when FEED1_ACARS isn't set, so
        # the global flag still means something in multi-feed mode.
        if [ -z "$ACARS_ON" ]; then
            if [ "$SLOT" -eq 1 ]; then ACARS_ON="${ENABLE_ACARS:-false}"; else ACARS_ON="false"; fi
        fi

        if [ -z "$LAT" ] || [ -z "$LON" ]; then
            echo "[feeds] WARNING: FEED${SLOT}_LAT and FEED${SLOT}_LON are required for slot ${SLOT}; skipping"
            SLOT=$((SLOT + 1))
            continue
        fi
        if ! _is_number "$LAT" || ! _is_number "$LON"; then
            echo "[feeds] WARNING: FEED${SLOT}_LAT/FEED${SLOT}_LON must be numeric ('${LAT}', '${LON}'); skipping slot ${SLOT}"
            SLOT=$((SLOT + 1))
            continue
        fi
        if ! _is_number "$ALT"; then
            echo "[feeds] WARNING: FEED${SLOT}_ALT is not numeric ('${ALT}'); using 0"
            ALT=0
        fi
        if ! echo "$COLOR" | grep -qE '^#[0-9a-fA-F]{3,8}$'; then
            echo "[feeds] WARNING: FEED${SLOT}_COLOR is not a hex color ('${COLOR}'); using default"
            COLOR="#4a9eff"
        fi

        if [ "$SLOT" -eq 1 ]; then
            # Slot 1 is always local (uses default nginx /data/ and /api/ blocks).
            # Also seed LATITUDE/LONGITUDE/etc so the rest of the script (tile
            # pre-cache, ENV_CONFIG fallback) gets the same coordinates.
            FEED_ID="local"
            LIVE_URL="/data/aircraft.json"
            API_BASE="/api"
            export LATITUDE="${LATITUDE:-$LAT}"
            export LONGITUDE="${LONGITUDE:-$LON}"
            export ALTITUDE="${ALTITUDE:-${ALT}ft}"
            export LOCATION_NAME="${LOCATION_NAME:-$NAME}"
        else
            FEED_ID="feed${SLOT}"
            LIVE_URL="/data/feeds/${SLOT}/aircraft.json"
            API_BASE="/api/feeds/${SLOT}"

            # A remote feed needs an upstream for live data and one for the
            # track API. Two ways to supply them:
            #   Simple — FEED{N}_URL: one host serves both (another adsb-3d).
            #   Split  — FEED{N}_DATA_HOST + FEED{N}_API_HOST: separate
            #            upstreams, e.g. a tar1090 for data plus a dedicated
            #            track-service for the API.
            eval "DATA_HOST=\${FEED${SLOT}_DATA_HOST:-}"
            eval "API_HOST=\${FEED${SLOT}_API_HOST:-}"
            if [ -n "$URL" ]; then
                # Strip protocol + trailing slash; that host serves both.
                HOST=$(echo "$URL" | sed -e 's|^https\?://||' -e 's|/$||')
                DATA_HOST="$HOST"
                API_HOST="$HOST"
            fi
            if [ -z "$DATA_HOST" ] || [ -z "$API_HOST" ]; then
                echo "[feeds] WARNING: remote slot ${SLOT} needs FEED${SLOT}_URL, or both FEED${SLOT}_DATA_HOST and FEED${SLOT}_API_HOST; skipping"
                SLOT=$((SLOT + 1))
                continue
            fi
            export "FEED${SLOT}_DATA_HOST=$DATA_HOST"
            export "FEED${SLOT}_API_HOST=$API_HOST"
        fi

        # Build the feed object with jq so free-text values (NAME above all)
        # are JSON-escaped instead of string-concatenated into the array.
        FEED_JSON=$(jq -cn \
            --arg id "$FEED_ID" \
            --arg name "$NAME" \
            --arg liveUrl "$LIVE_URL" \
            --arg apiBase "$API_BASE" \
            --arg color "$COLOR" \
            --argjson lat "$LAT" \
            --argjson lon "$LON" \
            --argjson alt "$ALT" \
            --argjson acars "$(_bool "$ACARS_ON")" \
            '{id: $id, name: $name, liveUrl: $liveUrl, apiBase: $apiBase, color: $color, home: {lat: $lat, lon: $lon, alt: $alt}}
             + (if $acars then {acars: {enabled: true}} else {} end)')
        if [ -z "$FEEDS_JSON_PARTS" ]; then
            FEEDS_JSON_PARTS="$FEED_JSON"
        else
            FEEDS_JSON_PARTS="${FEEDS_JSON_PARTS},${FEED_JSON}"
        fi

        echo "[feeds] Slot ${SLOT}: ${NAME} (${LAT}, ${LON})"
        SLOT=$((SLOT + 1))
    done

    FEED_COUNT=$((SLOT - 1))
    if [ "$FEED_COUNT" -gt 0 ]; then
        export FEEDS_CONFIG="[${FEEDS_JSON_PARTS}]"
        _validate_feeds_config "${FEEDS_CONFIG}"
        if [ "$FEED_COUNT" -ge 2 ] && [ -z "${FEED_MODE:-}" ]; then
            export FEED_MODE="multi"
        fi
        echo "[feeds] Synthesized FEEDS_CONFIG with ${FEED_COUNT} feed(s); FEED_MODE=${FEED_MODE:-single}"
    else
        echo "[feeds] WARNING: FEED1_NAME was set but no valid feeds parsed"
    fi
fi

# =============================================================================
# Validate/normalize everything interpolated into config.js
# =============================================================================
if [ -n "${LATITUDE:-}" ]; then _validate_number "LATITUDE" "${LATITUDE}"; fi
if [ -n "${LONGITUDE:-}" ]; then _validate_number "LONGITUDE" "${LONGITUDE}"; fi

# Strip unit suffix from ALTITUDE for JavaScript (e.g., "1234ft" -> "1234").
# mlat-client needs the suffix, but config.js needs a pure number. Runs after
# the FEEDN_* synthesis above so a FEED1_ALT-derived ALTITUDE is picked up.
ALTITUDE_NUM=$(echo "${ALTITUDE:-1234}" | sed 's/[^0-9.]//g')
if [ -z "$ALTITUDE_NUM" ]; then
    echo "[WARNING] ALTITUDE ('${ALTITUDE:-}') contains no digits; using 0"
    ALTITUDE_NUM=0
fi

case "${FEED_MODE:-}" in
    single|multi|"") ;;
    *)
        echo "[ERROR] FEED_MODE must be 'single' or 'multi', got: '${FEED_MODE}'"
        exit 1
        ;;
esac

if [ -n "${BASE_PATH:-}" ] && ! echo "${BASE_PATH}" | grep -qE '^(/[A-Za-z0-9._-]+)+$'; then
    echo "[ERROR] BASE_PATH must be a simple URL path like /adsb-3d, got: '${BASE_PATH}'"
    exit 1
fi

LOCATION_NAME_JS=$(_js_escape "${LOCATION_NAME:-}")
BASE_PATH_JS=$(_js_escape "${BASE_PATH:-}")
ENABLE_HISTORICAL_JS=$(_bool "${ENABLE_HISTORICAL:-false}")
ENABLE_ACARS_JS=$(_bool "${ENABLE_ACARS:-false}")
ENABLE_WEATHER3D_JS=$(_bool "${ENABLE_WEATHER3D:-false}")
ENABLE_WINDS_ALOFT_JS=$(_bool "${ENABLE_WINDS_ALOFT:-false}")
ENABLE_VOICE_JS=$(_bool "${ENABLE_VOICE:-false}")
ENABLE_TERRAIN_JS=$(_bool "${ENABLE_TERRAIN:-true}")
HIDE_TOWER_JS=$(_bool "${HIDE_TOWER:-false}")
ENABLE_UPDATE_CHECK_JS=$(_bool "${ENABLE_UPDATE_CHECK:-true}")
CARTO_API_KEY_JS=$(_js_escape "${CARTO_API_KEY:-}")

# Explore feed (pick any city): a worldwide aggregator's "aircraft within
# a radius" API behind the /data/explore/ proxy. EXPLORE_PROVIDER picks the
# aggregator; it defaults to flyitalyadsb when EXPLORE_API_KEY is set (the
# only one that needs a key) and stays off otherwise. Any key stays in
# nginx; only the enabled flag, provider id and poll cadence reach
# config.js. EXPLORE_POLL_S (default and minimum 10) is also the nginx cache window for
# each city, so upstream traffic is bounded at 60/EXPLORE_POLL_S requests a
# minute per city whatever the viewer count. All four providers answer in
# readsb's aircraft.json record format under an `ac` key; the frontend
# keeps a 250 NM scope, so the radius asked for is 250 NM (463 km).
#
# EXPLORE_FALLBACK_PROVIDER names a second aggregator. When the first one
# fails (connection error, timeout, 5xx, rate limited, or a rejected key)
# nginx retries that request against the second, so the feed keeps moving
# and falls back to the first on its own as soon as it answers again.
EXPLORE_ENABLED_JS=false
EXPLORE_DISABLED_DIRECTIVE="return 404;"
EXPLORE_UPSTREAM_HOST="127.0.0.1"
EXPLORE_UPSTREAM_PATH="/"
EXPLORE_AUTH_DIRECTIVE=""
EXPLORE_FALLBACK_HOST="127.0.0.1"
EXPLORE_FALLBACK_PATH="/"
EXPLORE_FALLBACK_AUTH_DIRECTIVE=""
EXPLORE_FALLBACK_DIRECTIVE=""
EXPLORE_FALLBACK_DISABLED_DIRECTIVE="return 502;"
EXPLORE_API_KEY="${EXPLORE_API_KEY:-}"
EXPLORE_PROVIDER="${EXPLORE_PROVIDER:-}"
EXPLORE_FALLBACK_PROVIDER="${EXPLORE_FALLBACK_PROVIDER:-}"
if [ -z "${EXPLORE_PROVIDER}" ] && [ -n "${EXPLORE_API_KEY}" ]; then
    EXPLORE_PROVIDER=flyitalyadsb
fi

# Sets _EX_HOST / _EX_PATH / _EX_AUTH for a provider id; "$2" names the
# variable in error messages. Exits on an unknown id or a missing key.
_explore_upstream() {
    _EX_AUTH=""
    case "$1" in
        flyitalyadsb)
            if [ -z "${EXPLORE_API_KEY}" ]; then
                echo "[ERROR] $2=flyitalyadsb needs EXPLORE_API_KEY (free at https://flyitalyadsb.com/en/data/api/)"
                exit 1
            fi
            _EX_HOST="api.flyitalyadsb.com"
            _EX_PATH='/v2/lat/$arg_lat/lon/$arg_lon/dist/463'
            _EX_AUTH='proxy_set_header X-Api-Key "'"${EXPLORE_API_KEY}"'";'
            ;;
        adsb.lol)
            _EX_HOST="api.adsb.lol"
            _EX_PATH='/v2/lat/$arg_lat/lon/$arg_lon/dist/250'
            ;;
        adsb.fi)
            _EX_HOST="opendata.adsb.fi"
            _EX_PATH='/api/v3/lat/$arg_lat/lon/$arg_lon/dist/250'
            ;;
        airplanes.live)
            _EX_HOST="api.airplanes.live"
            _EX_PATH='/v2/point/$arg_lat/$arg_lon/250'
            ;;
        *)
            echo "[ERROR] $2 must be one of: flyitalyadsb, adsb.lol, adsb.fi, airplanes.live (got '$1')"
            exit 1
            ;;
    esac
}

if [ -n "${EXPLORE_PROVIDER}" ]; then
    _explore_upstream "${EXPLORE_PROVIDER}" EXPLORE_PROVIDER
    EXPLORE_UPSTREAM_HOST="${_EX_HOST}"
    EXPLORE_UPSTREAM_PATH="${_EX_PATH}"
    EXPLORE_AUTH_DIRECTIVE="${_EX_AUTH}"
    EXPLORE_ENABLED_JS=true
    EXPLORE_DISABLED_DIRECTIVE=""
fi
if [ -n "${EXPLORE_FALLBACK_PROVIDER}" ]; then
    if [ -z "${EXPLORE_PROVIDER}" ]; then
        echo "[WARNING] EXPLORE_FALLBACK_PROVIDER is set without EXPLORE_PROVIDER; ignoring it"
        EXPLORE_FALLBACK_PROVIDER=""
    elif [ "${EXPLORE_FALLBACK_PROVIDER}" = "${EXPLORE_PROVIDER}" ]; then
        echo "[WARNING] EXPLORE_FALLBACK_PROVIDER is the same as EXPLORE_PROVIDER; ignoring it"
        EXPLORE_FALLBACK_PROVIDER=""
    else
        _explore_upstream "${EXPLORE_FALLBACK_PROVIDER}" EXPLORE_FALLBACK_PROVIDER
        EXPLORE_FALLBACK_HOST="${_EX_HOST}"
        EXPLORE_FALLBACK_PATH="${_EX_PATH}"
        EXPLORE_FALLBACK_AUTH_DIRECTIVE="${_EX_AUTH}"
        EXPLORE_FALLBACK_DISABLED_DIRECTIVE=""
        # 401/403: a revoked or mistyped key should not take the feed down.
        EXPLORE_FALLBACK_DIRECTIVE='proxy_intercept_errors on; error_page 401 403 429 500 502 503 504 = @explore_fallback;'
    fi
fi
EXPLORE_PROVIDER_JS=$(_js_escape "${EXPLORE_PROVIDER}")
EXPLORE_FALLBACK_PROVIDER_JS=$(_js_escape "${EXPLORE_FALLBACK_PROVIDER}")
EXPLORE_POLL_S="${EXPLORE_POLL_S:-10}"
if ! echo "${EXPLORE_POLL_S}" | grep -qE '^[0-9]+(\.[0-9]+)?$' || ! awk -v v="${EXPLORE_POLL_S}" 'BEGIN { exit !(v > 0) }'; then
    echo "[WARNING] EXPLORE_POLL_S must be a positive number ('${EXPLORE_POLL_S}'); using 10"
    EXPLORE_POLL_S=10
fi
# 10 s is the fastest the Explore feed polls. The aggregators are free
# community services; slower is yours to choose, faster is not.
if awk -v v="${EXPLORE_POLL_S}" 'BEGIN { exit !(v < 10) }'; then
    echo "[WARNING] EXPLORE_POLL_S=${EXPLORE_POLL_S} is below the 10 s minimum; using 10"
    EXPLORE_POLL_S=10
fi
EXPLORE_API_KEY="${EXPLORE_API_KEY:-}"
export EXPLORE_API_KEY EXPLORE_DISABLED_DIRECTIVE EXPLORE_POLL_S EXPLORE_UPSTREAM_HOST EXPLORE_UPSTREAM_PATH EXPLORE_AUTH_DIRECTIVE
export EXPLORE_FALLBACK_HOST EXPLORE_FALLBACK_PATH EXPLORE_FALLBACK_AUTH_DIRECTIVE EXPLORE_FALLBACK_DIRECTIVE EXPLORE_FALLBACK_DISABLED_DIRECTIVE

# ── Winds aloft (ENABLE_WINDS_ALOFT) ──────────────────────────────────────
# Forecast winds at altitude from Open-Meteo, proxied and cached for an
# hour at /wx/winds. Off by default: their free API is for non-commercial
# use, with a daily call allowance per deployment, and asks for on-screen
# credit (the app adds it while the layer is on). WINDS_API_KEY switches to
# their paid endpoint; the key stays in nginx and never reaches a browser.
WINDS_DISABLED_DIRECTIVE="return 404;"
WINDS_UPSTREAM_HOST="api.open-meteo.com"
WINDS_KEY_ARG=""
if [ "${ENABLE_WINDS_ALOFT_JS}" = "true" ]; then
    WINDS_DISABLED_DIRECTIVE=""
    if [ -n "${WINDS_API_KEY:-}" ]; then
        if echo "${WINDS_API_KEY}" | grep -qE '^[A-Za-z0-9_-]+$'; then
            WINDS_UPSTREAM_HOST="customer-api.open-meteo.com"
            WINDS_KEY_ARG="&apikey=${WINDS_API_KEY}"
            echo "Winds aloft enabled - /wx/winds proxied to ${WINDS_UPSTREAM_HOST} (with API key)"
        else
            echo "[WARNING] WINDS_API_KEY has unexpected characters; ignoring it and using the free endpoint"
        fi
    fi
    [ -z "${WINDS_KEY_ARG}" ] && echo "Winds aloft enabled - /wx/winds proxied to ${WINDS_UPSTREAM_HOST} (free tier, non-commercial)"
fi
export WINDS_DISABLED_DIRECTIVE WINDS_UPSTREAM_HOST WINDS_KEY_ARG

# ── ACARS Drama Jumpseat (JUMPSEAT_API_KEY) ───────────────────────────────
# With a key, selecting an aircraft looks up what the ACARS Drama network
# heard from it (feed/jumpseat.ts) through the /jumpseat/aircraft proxy.
# The key is the operator's own Jumpseat membership (people who feed ACARS
# Drama get one; their API is for personal projects): it is rendered into
# nginx only, never into config.js. A key with characters that could not
# sit inside a quoted nginx string is ignored rather than stopping the
# container over an optional feature.
JUMPSEAT_ENABLED_JS=false
JUMPSEAT_DISABLED_DIRECTIVE="return 404;"
JUMPSEAT_AUTH_DIRECTIVE=""
if [ -n "${JUMPSEAT_API_KEY:-}" ]; then
    if printf '%s' "${JUMPSEAT_API_KEY}" | grep -qE '^[A-Za-z0-9_.~-]+$'; then
        JUMPSEAT_ENABLED_JS=true
        JUMPSEAT_DISABLED_DIRECTIVE=""
        JUMPSEAT_AUTH_DIRECTIVE='proxy_set_header Authorization "Bearer '"${JUMPSEAT_API_KEY}"'";'
        case "${JUMPSEAT_API_KEY}" in
            sk_adjs_*) ;;
            *) echo "[WARNING] JUMPSEAT_API_KEY does not start with sk_adjs_; ACARS Drama may reject it" ;;
        esac
        echo "ACARS Drama Jumpseat enabled - /jumpseat/aircraft proxied to api.jumpseat.acarsdrama.com (held to 10 requests a minute)"
    else
        echo "[WARNING] JUMPSEAT_API_KEY may only contain letters, digits, '_', '.', '~' and '-'; ignoring it"
    fi
fi
export JUMPSEAT_DISABLED_DIRECTIVE JUMPSEAT_AUTH_DIRECTIVE

# Generate config.js from environment variables
cat > /usr/share/nginx/html/config.js <<EOF
// Auto-generated configuration from environment variables

// BASE_PATH configuration
// Can be set explicitly via BASE_PATH env var, or auto-detected from URL
const CONFIGURED_BASE_PATH = '${BASE_PATH_JS}';
const AUTO_BASE_PATH = (() => {
    // If explicitly configured, use that
    if (CONFIGURED_BASE_PATH) {
        return CONFIGURED_BASE_PATH;
    }

    // Otherwise, auto-detect from URL path
    const path = window.location.pathname;

    // Common subdirectory patterns
    if (path.startsWith('/3d')) return '/3d';
    if (path.startsWith('/adsb')) return '/adsb';
    if (path.startsWith('/adsb-3d')) return '/adsb-3d';

    // Default to root deployment
    return '';
})();

// Project version (from /VERSION in the image; "+<build>" marks a non-release build)
window.APP_VERSION = '${ADSB3D_VERSION}';

// Environment configuration
window.ENV_CONFIG = {
    homeLocation: {
        lat: ${LATITUDE:-45.0000},
        lon: ${LONGITUDE:--90.0000},
        alt: ${ALTITUDE_NUM}
    },
    locationName: '${LOCATION_NAME_JS}'
};

// ADSB configuration
window.ADSB_CONFIG = {
    BASE_PATH: AUTO_BASE_PATH
};

// Historical mode configuration
// When enabled, expects track-service to be running
window.HISTORICAL_CONFIG = {
    enabled: ${ENABLE_HISTORICAL_JS}
};

// ACARS mode configuration
// When enabled, expects acars-service to be running
window.ACARS_CONFIG = {
    enabled: ${ENABLE_ACARS_JS}
};

// 3D storms (NOAA MRMS volume via weather-service, US coverage only).
// When enabled, the settings panel shows the "3D storms" toggle and the
// frontend polls /weather-api/volume.
window.WEATHER3D_CONFIG = {
    enabled: ${ENABLE_WEATHER3D_JS}
};

// Winds aloft (Open-Meteo forecast through the /wx/winds proxy). When
// enabled, the settings panel shows the "Winds aloft" rows.
window.WINDS_CONFIG = {
    enabled: ${ENABLE_WINDS_ALOFT_JS}
};

// ACARS Drama Jumpseat lookups for the selected aircraft, through the
// /jumpseat/aircraft proxy (JUMPSEAT_API_KEY). The key stays in nginx.
window.JUMPSEAT_CONFIG = {
    enabled: ${JUMPSEAT_ENABLED_JS}
};

// Voice scanner configuration (VHF AM aviation voice).
// When enabled, expects the voice-events sidecar (VOICE_EVENTS_HOST):
//   - /voice/calls            -> JSON index of recorded transmissions
//   - /voice/calls/<id>/audio -> per-call MP3 (Range-capable)
//   - /voice/ws               -> WebSocket push for new calls + activity
// VOICE_STREAM_HOST keeps the legacy /voice/scanner.mp3 nginx block valid
// but the frontend no longer plays the mixed stream. See docs/VOICE.md.
window.VOICE_CONFIG = {
    enabled: ${ENABLE_VOICE_JS}
};

// Tower visibility (set HIDE_TOWER=true to hide home tower marker and remove toggle)
window.TOWER_CONFIG = {
    hidden: ${HIDE_TOWER_JS}
};

// Terrain configuration (AWS Terrain-RGB tiles - free, no API key).
// Deploy-level kill switch; users also get a per-browser settings toggle.
window.TERRAIN_CONFIG = {
    enabled: ${ENABLE_TERRAIN_JS}
};

// Update check. When enabled the CONTAINER (never the browser) asks GitHub
// once a day for the latest release and writes /update.json; the settings
// panel reads that same-origin file and shows a badge when it is newer.
window.UPDATE_CHECK_CONFIG = {
    enabled: ${ENABLE_UPDATE_CHECK_JS}
};

// Route lookups (origin / destination, from adsb.im). Off until the
// operator sets a real ROUTE_API_CONTACT; the frontend then never asks.
window.ROUTE_CONFIG = {
    enabled: ${ROUTES_ENABLED_JS}
};

// Basemap provider configuration. CARTO tiles are fetched by the browser
// directly from CARTO's CDN with this key (their terms forbid proxying);
// empty hides the CARTO basemaps and falls back to OpenStreetMap.
window.MAP_CONFIG = {
    cartoApiKey: '${CARTO_API_KEY_JS}'
};

// Explore feed: watch any preset city through a global aggregator's
// radius API (EXPLORE_PROVIDER). Any key never leaves nginx; the id picks
// the attribution line in the frontend.
window.EXPLORE_CONFIG = {
    enabled: ${EXPLORE_ENABLED_JS},
    pollS: ${EXPLORE_POLL_S},
    provider: '${EXPLORE_PROVIDER_JS}',
    fallbackProvider: '${EXPLORE_FALLBACK_PROVIDER_JS}'
};

// Multi-feed configuration
// single = local feed only (no dropdown)
// multi = feed selector dropdown with all configured feeds
window.FEED_MODE_CONFIG = {
    mode: '${FEED_MODE:-single}'
};

// Feeds configuration
// In single mode: auto-generated from LATITUDE/LONGITUDE/LOCATION_NAME
// In multi mode: parsed from FEEDS_CONFIG env var (JSON array)
window.FEEDS_CONFIG = ${FEEDS_CONFIG:-null};
EOF

echo "Generated config.js with location: ${LOCATION_NAME:-[no name set]} (${LATITUDE:-45.0000}, ${LONGITUDE:--90.0000}, ${ALTITUDE:-1234})"

# BASE_PATH configuration
if [ -n "${BASE_PATH}" ]; then
    echo "BASE_PATH explicitly configured: ${BASE_PATH}"
else
    echo "BASE_PATH will be auto-detected from URL (supports /3d, /adsb, /adsb-3d, or root)"
fi

# Historical mode configuration
if [ "${ENABLE_HISTORICAL:-false}" = "true" ]; then
    echo "Historical mode enabled - Track Service will be auto-detected at /api/health"
else
    echo "Historical mode disabled - running in live-only mode"
fi

# ACARS mode configuration
if [ "${ENABLE_ACARS}" = "true" ]; then
    echo "ACARS mode enabled - ACARS Service will be auto-detected at /acars-api/health"
else
    echo "ACARS mode disabled"
fi

# 3D storms configuration
if [ "${ENABLE_WEATHER3D}" = "true" ]; then
    echo "3D storms enabled - weather-service will be auto-detected at /weather-api/health"
else
    echo "3D storms disabled"
fi

if [ "${EXPLORE_ENABLED_JS}" = "true" ]; then
    echo "Explore feed enabled - /data/explore/ proxied to ${EXPLORE_UPSTREAM_HOST} (${EXPLORE_PROVIDER}, poll every ${EXPLORE_POLL_S}s)"
    if [ -n "${EXPLORE_FALLBACK_PROVIDER}" ]; then
        echo "Explore fallback - ${EXPLORE_FALLBACK_HOST} (${EXPLORE_FALLBACK_PROVIDER}) takes over when ${EXPLORE_PROVIDER} fails"
    fi
else
    echo "Explore feed disabled (set EXPLORE_PROVIDER, or EXPLORE_API_KEY for FlyItalyADSB, to pick any city)"
fi

# Voice scanner configuration
if [ "${ENABLE_VOICE}" = "true" ]; then
    echo "Voice scanner enabled - /voice/calls + /voice/ws proxied to ${VOICE_EVENTS_HOST}"
else
    echo "Voice scanner disabled (set ENABLE_VOICE=true to enable; requires the voice-services stack)"
fi

# Terrain configuration (default enabled - AWS tiles are free)
if [ "${ENABLE_TERRAIN:-true}" = "true" ]; then
    echo "3D Terrain enabled - using AWS Terrain-RGB tiles"
else
    echo "3D Terrain disabled via ENABLE_TERRAIN=false"
fi

# Feed mode configuration
if [ "${FEED_MODE}" = "multi" ]; then
    if [ -n "${FEEDS_CONFIG}" ]; then
        FEED_COUNT=$(echo "${FEEDS_CONFIG}" | jq 'length')
        echo "Feed mode: MULTI - ${FEED_COUNT} feeds configured via FEEDS_CONFIG"
    else
        echo "Feed mode: MULTI - Using auto-generated local feed (no FEEDS_CONFIG provided)"
    fi
else
    echo "Feed mode: SINGLE - Local feed only (no dropdown)"
fi

# Parse FEEDER_URL to extract full base URL for nginx
# Supports:
#   - FEEDER_URL=http://192.0.2.50:8080
#   - FEEDER_URL=http://ultrafeeder
#   - FEEDER_URL=https://adsb.example.com
#   - FEEDER_URL=http://skymon.ruskowski.de/tar1090  (preserves /tar1090 path)
# Falls back to FEEDER_HOST for backward compatibility
if [ -n "${FEEDER_URL}" ]; then
    # Remove protocol prefix but preserve hostname, port, and path
    export FEEDER_HOST=$(echo "${FEEDER_URL}" | sed -e 's|^https\?://||')
    # Extract just the hostname (no port, no path) for Host header
    export FEEDER_HOSTNAME=$(echo "${FEEDER_HOST}" | sed -e 's|:.*||' -e 's|/.*||')
    echo "Using feeder URL: ${FEEDER_URL} (nginx upstream: ${FEEDER_HOST}, hostname: ${FEEDER_HOSTNAME})"
elif [ -n "${FEEDER_HOST}" ]; then
    # Backward compatibility: use FEEDER_HOST directly
    export FEEDER_HOSTNAME=$(echo "${FEEDER_HOST}" | sed -e 's|:.*||' -e 's|/.*||')
    echo "Using feeder host (legacy): ${FEEDER_HOST} (hostname: ${FEEDER_HOSTNAME})"
else
    # Default fallback
    export FEEDER_HOST=ultrafeeder
    export FEEDER_HOSTNAME=ultrafeeder
    echo "Using default feeder host: ${FEEDER_HOST}"
fi

# Set default TRACK_API_HOST if not provided (for nginx proxy)
export TRACK_API_HOST=${TRACK_API_HOST:-track-service:8000}
echo "Track Service host for proxy: ${TRACK_API_HOST}"

# Set default ACARS_API_HOST if not provided (for nginx proxy)
export ACARS_API_HOST=${ACARS_API_HOST:-acars-service:8000}
echo "ACARS Service host for proxy: ${ACARS_API_HOST}"

# Set default WEATHER_API_HOST if not provided (for nginx proxy)
export WEATHER_API_HOST=${WEATHER_API_HOST:-weather-service:8000}
echo "Weather Service host for proxy: ${WEATHER_API_HOST}"

# Voice host wiring.
if [ "${ENABLE_VOICE:-false}" = "true" ]; then
    # Voice enabled — both upstream hosts are required. Without them envsubst
    # produces an invalid proxy_pass and nginx refuses to start. Fail fast
    # with a clear message instead of a cryptic nginx syntax error.
    if [ -z "${VOICE_STREAM_HOST:-}" ] || [ -z "${VOICE_EVENTS_HOST:-}" ]; then
        echo "[ERROR] ENABLE_VOICE=true requires both VOICE_STREAM_HOST and VOICE_EVENTS_HOST."
        echo "[ERROR]   VOICE_STREAM_HOST=<icecast-host>:<port>   e.g. voice-icecast:8000"
        echo "[ERROR]   VOICE_EVENTS_HOST=<events-host>:<port>    e.g. voice-events:8001"
        echo "[ERROR] See docs/VOICE.md. Refusing to start with an invalid nginx config."
        exit 1
    fi
else
    # Voice disabled — set dummy hosts so envsubst still produces valid nginx
    # syntax (proxy_pass http:///... would otherwise stop nginx from starting).
    export VOICE_STREAM_HOST=${VOICE_STREAM_HOST:-127.0.0.1:65535}
    export VOICE_EVENTS_HOST=${VOICE_EVENTS_HOST:-127.0.0.1:65535}
fi

# =============================================================================
# Host value validation
# =============================================================================
# Host values are embedded verbatim into nginx proxy_pass directives.
# Guard against shell/nginx injection by restricting to safe characters.
_validate_host() {
    local varname="$1"
    local val="$2"
    # Allow: hostname, IP, hostname:port, IP:port (with optional path prefix)
    if ! echo "$val" | grep -qE '^[A-Za-z0-9._:/-]+$'; then
        echo "[ERROR] ${varname} contains invalid characters: '${val}'"
        echo "[ERROR] Host values must match ^[A-Za-z0-9._:/-]+\$"
        exit 1
    fi
}
_validate_host "FEEDER_HOST" "${FEEDER_HOST}"
_validate_host "TRACK_API_HOST" "${TRACK_API_HOST}"
_validate_host "ACARS_API_HOST" "${ACARS_API_HOST}"
_validate_host "WEATHER_API_HOST" "${WEATHER_API_HOST}"

# =============================================================================
# Env-driven CORS (CORS_ALLOW_ORIGIN)
# =============================================================================
# The app is same-origin through this nginx by default — CORS_HEADERS stays
# empty (feature off) unless CORS_ALLOW_ORIGIN is explicitly set, e.g. when
# another origin consumes /data/, /api/, /voice/calls, or /acars-api/
# directly. When set, it replaces the hardcoded CORS triplets in the
# template AND is embedded directly into the two generated feed blocks below.
CORS_HEADERS=""
if [ -n "${CORS_ALLOW_ORIGIN:-}" ]; then
    if ! echo "${CORS_ALLOW_ORIGIN}" | grep -qE '^([*]|https?://[A-Za-z0-9.:-]+)$'; then
        echo "[ERROR] CORS_ALLOW_ORIGIN must be '*' or an http(s) origin like https://example.com, got: '${CORS_ALLOW_ORIGIN}'"
        exit 1
    fi
    CORS_ORIGIN_JS=$(_js_escape "${CORS_ALLOW_ORIGIN}")
    CORS_HEADERS="add_header Access-Control-Allow-Origin \"${CORS_ORIGIN_JS}\" always;
        add_header Access-Control-Allow-Methods 'GET, POST, OPTIONS' always;
        add_header Access-Control-Allow-Headers 'Origin, Content-Type, Accept' always;"
    echo "[cors] CORS_ALLOW_ORIGIN set — nginx will send Access-Control-Allow-Origin: ${CORS_ALLOW_ORIGIN}"
else
    echo "[cors] CORS_ALLOW_ORIGIN not set — no CORS headers added (app is same-origin through nginx)"
fi
export CORS_HEADERS

# =============================================================================
# Trusted fronting reverse proxy (TRUSTED_PROXY_CIDR)
# =============================================================================
# Needed for per-client rate limiting (limit_req keys on $binary_remote_addr)
# to see real client IPs when this container sits behind another reverse
# proxy. Empty/off by default.
REAL_IP_DIRECTIVES=""
if [ -n "${TRUSTED_PROXY_CIDR:-}" ]; then
    SET_REAL_IP_LINES=""
    OLD_IFS="$IFS"
    IFS=','
    for CIDR in ${TRUSTED_PROXY_CIDR}; do
        IFS="$OLD_IFS"
        CIDR=$(echo "$CIDR" | sed 's/^ *//;s/ *$//')
        [ -z "$CIDR" ] && continue
        if ! echo "$CIDR" | grep -qE '^[0-9a-fA-F.:]+(/[0-9]{1,3})?$'; then
            echo "[ERROR] TRUSTED_PROXY_CIDR entry is not a valid CIDR/IP: '${CIDR}'"
            exit 1
        fi
        SET_REAL_IP_LINES="${SET_REAL_IP_LINES}    set_real_ip_from ${CIDR};
"
        IFS=','
    done
    IFS="$OLD_IFS"
    if [ -n "$SET_REAL_IP_LINES" ]; then
        REAL_IP_DIRECTIVES="${SET_REAL_IP_LINES}    real_ip_header X-Forwarded-For;
    real_ip_recursive on;"
        echo "[real-ip] TRUSTED_PROXY_CIDR set — trusting X-Forwarded-For from: ${TRUSTED_PROXY_CIDR}"
    fi
else
    echo "[real-ip] TRUSTED_PROXY_CIDR not set — using the direct connecting IP for rate limiting"
fi
export REAL_IP_DIRECTIVES

# =============================================================================
# Dynamic Feed Configuration (nginx proxy blocks generated from FEEDS_CONFIG)
# =============================================================================
# FEEDS_CONFIG JSON array defines feeds. For each remote feed (non-local),
# we generate nginx location blocks using FEED{N}_DATA_HOST and FEED{N}_API_HOST
# environment variables, where N is the feed's slot number (2, 3, 4, etc.)
#
# The slot number is derived from the feed's apiBase path:
#   /api/feeds/2 -> slot 2 -> FEED2_DATA_HOST, FEED2_API_HOST
#   /api/feeds/3 -> slot 3 -> FEED3_DATA_HOST, FEED3_API_HOST
# =============================================================================

FEED_DATA_BLOCKS=""
FEED_API_BLOCKS=""

if [ -n "${FEEDS_CONFIG}" ] && [ "${FEEDS_CONFIG}" != "null" ]; then
    echo "[feeds] Parsing FEEDS_CONFIG for remote feeds..."

    # Get number of feeds
    FEED_COUNT=$(echo "${FEEDS_CONFIG}" | jq 'length')
    echo "[feeds] Found ${FEED_COUNT} feed(s) in configuration"

    # Process each feed
    i=0
    while [ $i -lt $FEED_COUNT ]; do
        FEED_ID=$(echo "${FEEDS_CONFIG}" | jq -r ".[$i].id")
        FEED_NAME=$(echo "${FEEDS_CONFIG}" | jq -r ".[$i].name")
        LIVE_URL=$(echo "${FEEDS_CONFIG}" | jq -r ".[$i].liveUrl")
        API_BASE=$(echo "${FEEDS_CONFIG}" | jq -r ".[$i].apiBase")

        # Skip local feed (handled by default /data/ and /api/ blocks)
        if [ "$FEED_ID" = "local" ]; then
            echo "[feeds] Slot 1 (local): ${FEED_NAME} -> using default nginx blocks"
            i=$((i + 1))
            continue
        fi

        # Extract slot number from apiBase (e.g., /api/feeds/2 -> 2)
        SLOT=$(echo "$API_BASE" | sed -n 's|.*/feeds/\([0-9]*\).*|\1|p')

        if [ -z "$SLOT" ]; then
            echo "[feeds] WARNING: Could not determine slot number from apiBase: $API_BASE"
            i=$((i + 1))
            continue
        fi

        # Look up environment variables for this slot
        DATA_HOST_VAR="FEED${SLOT}_DATA_HOST"
        API_HOST_VAR="FEED${SLOT}_API_HOST"

        eval DATA_HOST=\${$DATA_HOST_VAR:-}
        eval API_HOST=\${$API_HOST_VAR:-}

        if [ -z "$DATA_HOST" ] || [ -z "$API_HOST" ]; then
            echo "[feeds] WARNING: Slot ${SLOT} (${FEED_NAME}): Missing ${DATA_HOST_VAR} or ${API_HOST_VAR}"
            i=$((i + 1))
            continue
        fi

        _validate_host "$DATA_HOST_VAR" "$DATA_HOST"
        _validate_host "$API_HOST_VAR" "$API_HOST"

        echo "[feeds] Slot ${SLOT}: ${FEED_NAME} -> data=${DATA_HOST}, api=${API_HOST}"

        # Extract data path prefix from liveUrl (e.g., /data/feeds/2/aircraft.json -> /data/feeds/2/)
        DATA_PATH=$(echo "$LIVE_URL" | sed 's|/[^/]*$|/|')

        # Generate nginx data proxy block
        FEED_DATA_BLOCKS="${FEED_DATA_BLOCKS}
    # Feed slot ${SLOT}: ${FEED_NAME} - live data proxy
    location ${DATA_PATH} {
        include /etc/nginx/security-headers.conf;
        proxy_pass http://${DATA_HOST}/data/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        proxy_connect_timeout 10s;
        proxy_read_timeout 30s;
        ${CORS_HEADERS}
    }
"

        # Generate nginx WS proxy block FIRST so it wins prefix-match against
        # the broader API block below for paths under ${API_BASE}/ws/. The
        # local /ws/ block has the same shape — long timeouts, buffering off
        # — required for a persistent /ws/live socket.
        FEED_API_BLOCKS="${FEED_API_BLOCKS}
    # Feed slot ${SLOT}: ${FEED_NAME} - WS proxy
    location ${API_BASE}/ws/ {
        set \$feed${SLOT}_ws ${API_HOST};
        rewrite ^${API_BASE}/ws/(.*)\$ /ws/\$1 break;
        proxy_pass http://\$feed${SLOT}_ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_connect_timeout 10s;
        proxy_buffering off;
    }
"

        # Generate nginx API proxy block
        FEED_API_BLOCKS="${FEED_API_BLOCKS}
    # Feed slot ${SLOT}: ${FEED_NAME} - API proxy
    location ${API_BASE}/ {
        include /etc/nginx/security-headers.conf;
        limit_req zone=track_api_limit burst=20 nodelay;
        limit_req_status 429;
        set \$block_query 0;
        if (\$arg_max_tracks ~ \"^(1000[1-9]|10[1-9][0-9]{2}|1[1-9][0-9]{3}|[2-9][0-9]{4}|[0-9]{6,})\$\") {
            set \$block_query 1;
        }
        if (\$block_query = 1) {
            return 413;
        }
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
        proxy_connect_timeout 15s;
        add_header X-RateLimit-Limit \"60/min\" always;
        add_header X-RateLimit-Burst \"20\" always;
        set \$feed${SLOT}_api ${API_HOST};
        rewrite ^${API_BASE}/(.*)\$ /\$1 break;
        proxy_pass http://\$feed${SLOT}_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        ${CORS_HEADERS}
    }
"

        i=$((i + 1))
    done
else
    echo "[feeds] No FEEDS_CONFIG provided - single feed mode"
fi

# Discover the current FAA chart cycle date from vfrmap.com so the sectional/
# IFR tile proxies stay valid through the next 56-day refresh. The cycle is
# embedded in vfrmap.com's frontend JS as `f='YYYYMMDD'`. Best-effort: retry
# a few times (transient network blips at boot are common), and if every
# attempt fails, fall back to an empty value so sectional tiles 404 cleanly
# while every other basemap keeps working. There's no background re-scrape —
# by design, an occasional container restart is what picks up a new cycle.
VFRMAP_CYCLE=""
VFRMAP_ATTEMPT=1
while [ "$VFRMAP_ATTEMPT" -le 3 ]; do
    VFRMAP_CYCLE="$(curl -fsS --max-time 5 https://vfrmap.com/js/map.js?7 2>/dev/null \
        | grep -oE "f='[0-9]{8}'" | head -1 | grep -oE '[0-9]{8}' || true)"
    [ -n "$VFRMAP_CYCLE" ] && break
    echo "[vfrmap] attempt ${VFRMAP_ATTEMPT}/3 failed to fetch chart cycle"
    VFRMAP_ATTEMPT=$((VFRMAP_ATTEMPT + 1))
    [ "$VFRMAP_ATTEMPT" -le 3 ] && sleep 5
done
if [ -n "$VFRMAP_CYCLE" ]; then
    echo "[vfrmap] FAA chart cycle: $VFRMAP_CYCLE"
else
    echo "[vfrmap] WARN: could not fetch chart cycle from vfrmap.com after 3 attempts — sectional tiles will be unavailable until next restart"
fi
export VFRMAP_CYCLE

# Custom DNS resolver for nginx's dynamic upstream resolution (issue #6:
# Kubernetes deployments were hand-editing the generated config to swap
# Docker's embedded DNS for CoreDNS, and the template re-render on every
# boot clobbered the edit). Accepts one or more space-separated addresses,
# as the nginx resolver directive does. Restricted to IP-address characters
# — this is interpolated into the config, and `nginx -t` below is the
# backstop, not the first line of defense.
DNS_RESOLVER="${DNS_RESOLVER:-127.0.0.11}"
if [ -z "$DNS_RESOLVER" ] || [ -n "$(printf '%s' "$DNS_RESOLVER" | tr -d '0-9a-fA-F:. ')" ]; then
    echo "[ERROR] DNS_RESOLVER must be one or more IP addresses (got: ${DNS_RESOLVER})"
    exit 1
fi
export DNS_RESOLVER

# Render nginx config from the pristine template on every boot (never read
# conf.d/default.conf back in) — this is what makes `docker restart`
# idempotent. Previously this step read-and-overwrote conf.d/default.conf in
# place, so the ### DYNAMIC_FEED_*_BLOCKS ### markers were consumed on first
# boot and a restart silently kept stale (or doubled-up) feed blocks.
envsubst '${ADSB3D_USER_AGENT} ${ROUTES_DISABLED_DIRECTIVE} ${WINDS_DISABLED_DIRECTIVE} ${WINDS_UPSTREAM_HOST} ${WINDS_KEY_ARG} ${JUMPSEAT_DISABLED_DIRECTIVE} ${JUMPSEAT_AUTH_DIRECTIVE} ${EXPLORE_DISABLED_DIRECTIVE} ${EXPLORE_POLL_S} ${EXPLORE_UPSTREAM_HOST} ${EXPLORE_UPSTREAM_PATH} ${EXPLORE_AUTH_DIRECTIVE} ${EXPLORE_FALLBACK_HOST} ${EXPLORE_FALLBACK_PATH} ${EXPLORE_FALLBACK_AUTH_DIRECTIVE} ${EXPLORE_FALLBACK_DIRECTIVE} ${EXPLORE_FALLBACK_DISABLED_DIRECTIVE} ${FEEDER_HOST} ${FEEDER_HOSTNAME} ${TRACK_API_HOST} ${ACARS_API_HOST} ${WEATHER_API_HOST} ${VOICE_STREAM_HOST} ${VOICE_EVENTS_HOST} ${VFRMAP_CYCLE} ${CORS_HEADERS} ${REAL_IP_DIRECTIVES} ${DNS_RESOLVER}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

# Then, insert dynamic feed blocks at placeholders
if [ -n "$FEED_DATA_BLOCKS" ]; then
    # Use awk to insert blocks (sed has issues with multiline)
    awk -v blocks="$FEED_DATA_BLOCKS" '{
        if (/### DYNAMIC_FEED_DATA_BLOCKS ###/) {
            print blocks
        } else {
            print
        }
    }' /etc/nginx/conf.d/default.conf > /etc/nginx/conf.d/default.conf.tmp
    mv /etc/nginx/conf.d/default.conf.tmp /etc/nginx/conf.d/default.conf
fi

if [ -n "$FEED_API_BLOCKS" ]; then
    awk -v blocks="$FEED_API_BLOCKS" '{
        if (/### DYNAMIC_FEED_API_BLOCKS ###/) {
            print blocks
        } else {
            print
        }
    }' /etc/nginx/conf.d/default.conf > /etc/nginx/conf.d/default.conf.tmp
    mv /etc/nginx/conf.d/default.conf.tmp /etc/nginx/conf.d/default.conf
fi

echo "[nginx] Configuration generated with $(echo "$FEED_DATA_BLOCKS" | grep -c 'location' || echo 0) remote feed(s)"

# Start background tile pre-caching (non-blocking)
# Only if tiles directory is writable (volume mounted)
if [ -d "/tiles" ] && [ -w "/tiles" ]; then
    echo "Starting background tile pre-cache..."
    precache_tiles &
else
    echo "Tile caching disabled (no /tiles volume mounted)"
fi

# ---------------------------------------------------------------------------
# Update check (ENABLE_UPDATE_CHECK, default true). Old installs cannot be
# reached by anything we control — the only reason an operator learns a
# release exists is this. It runs in the container, not in viewers'
# browsers, so GitHub sees one request per deployment per day and no
# viewer IPs. The result lands in /update.json, which nginx serves same-
# origin with no-cache headers and the settings panel reads. Any failure
# (offline host, rate limit, odd response) just keeps the previous file.
# ---------------------------------------------------------------------------
UPDATE_JSON=/usr/share/nginx/html/update.json
UPDATE_CHECK_URL="https://api.github.com/repos/hook-365/adsb-3d/releases/latest"
rm -f "$UPDATE_JSON"

# "1.2.3" style only; strips "+build" first so dev builds compare as their base.
_semver_base() {
    printf '%s' "$1" | sed -e 's/^v//' -e 's/[+-].*$//'
}
# prints "newer" when $1 > $2 (both X.Y.Z), else "same"
_semver_newer() {
    awk -v a="$1" -v b="$2" 'BEGIN {
        n = split(a, x, "."); split(b, y, ".");
        for (i = 1; i <= 3; i++) {
            if ((x[i]+0) > (y[i]+0)) { print "newer"; exit }
            if ((x[i]+0) < (y[i]+0)) { print "same"; exit }
        }
        print "same"
    }'
}

update_check_once() {
    LATEST_TAG=$(curl -fsS --max-time 10 \
        -H "Accept: application/vnd.github+json" \
        -A "$ADSB3D_USER_AGENT (update check)" \
        "$UPDATE_CHECK_URL" 2>/dev/null \
        | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)
    LATEST=$(_semver_base "$LATEST_TAG")
    case "$LATEST" in
        [0-9]*.[0-9]*.[0-9]*) ;;
        *) echo "[update] check failed (no release tag in response)"; return 1 ;;
    esac
    CURRENT=$(_semver_base "$ADSB3D_VERSION")
    NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    printf '{"current":"%s","latest":"%s","url":"https://github.com/hook-365/adsb-3d/releases/tag/%s","checkedAt":"%s"}\n' \
        "$ADSB3D_VERSION" "$LATEST" "$LATEST_TAG" "$NOW" > "$UPDATE_JSON.tmp" \
        && mv "$UPDATE_JSON.tmp" "$UPDATE_JSON"
    if [ "$(_semver_newer "$LATEST" "$CURRENT")" = "newer" ]; then
        echo "[update] v${LATEST} is available (running ${ADSB3D_VERSION}): https://github.com/hook-365/adsb-3d/releases/tag/${LATEST_TAG}"
    else
        echo "[update] ${ADSB3D_VERSION} is current (latest release ${LATEST})"
    fi
}

update_check_loop() {
    sleep 60
    while :; do
        if update_check_once; then
            sleep 86400
        else
            sleep 3600
        fi
    done
}

if [ "$(_bool "${ENABLE_UPDATE_CHECK:-true}")" = "true" ]; then
    echo "[update] daily release check enabled (ENABLE_UPDATE_CHECK=false to turn off)"
    update_check_loop &
else
    echo "[update] release check disabled"
fi

# ---------------------------------------------------------------------------
# Procedure data refresh (ENABLE_DATA_REFRESH, default true). The FAA
# replaces its instrument procedures, airways and navaids every 28 days,
# and the copy baked into this image goes out of date with them. Once a day
# refresh-cifp.py asks the FAA which edition is current and, when it is
# newer than the image's and than what was already built, downloads it
# (about 9 MB) and rebuilds the app's data from it under /cifp/, where the
# frontend prefers it to its bundled copy. It is the same generator the
# image's own data was built with. Server-side only: the FAA sees one
# request per deployment per day and no viewer IPs. Any failure keeps
# whatever is already there.
# ---------------------------------------------------------------------------
CIFP_DIR=/usr/share/nginx/html/cifp
rm -rf "$CIFP_DIR"

data_refresh_loop() {
    sleep 90
    while :; do
        ADSB3D_USER_AGENT="$ADSB3D_USER_AGENT (data refresh)" nice -n 10 python3 /opt/adsb3d/scripts/refresh-cifp.py \
            --serve "$CIFP_DIR" --bundled /opt/adsb3d/cifp-edition.json > /tmp/cifp-refresh.log 2>&1 \
            && CIFP_RC=0 || CIFP_RC=$?
        # The last line says what happened; the rest is the generators' counts.
        tail -n 1 /tmp/cifp-refresh.log | sed 's/^/[data] /'
        if [ "$CIFP_RC" -eq 0 ]; then
            sleep 86400
        else
            sleep 21600
        fi
    done
}

if [ "$(_bool "${ENABLE_DATA_REFRESH:-true}")" = "true" ]; then
    echo "[data] daily procedure data refresh enabled (ENABLE_DATA_REFRESH=false to turn off)"
    data_refresh_loop &
else
    echo "[data] procedure data refresh disabled"
fi

# Validate the rendered config before handing off to nginx. A malformed
# generated block (bad feed data, a busted envsubst substitution) should
# fail the container loudly instead of nginx refusing to start with a
# cryptic message buried in `docker logs`.
if ! nginx -t 2>&1; then
    echo "[ERROR] generated nginx config failed validation"
    echo "[ERROR] last 50 lines of /etc/nginx/conf.d/default.conf:"
    tail -n 50 /etc/nginx/conf.d/default.conf
    exit 1
fi

# Start nginx
exec nginx -g "daemon off;"
