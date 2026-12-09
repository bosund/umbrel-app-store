# Noodle Gallery kan vælges i stedet for den officielle Immich af apps, der
# afhænger af "immich" (implements: immich i manifestet). umbrelOS indlæser
# denne fil for sådanne apps, når Noodle Gallery er valgt. Med den officielle
# Immich er variablerne ikke sat, og appsene bruger Immichs egne navne
# (immich_server_1, immich_postgres_1, port 2283).
export APP_IMMICH_SERVER_HOST="bosund-noodle-gallery_server_1"
export APP_IMMICH_DB_HOST="bosund-noodle-gallery_postgres_1"
export APP_IMMICH_PORT="2285"
