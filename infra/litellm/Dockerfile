# use -database instead of plain litellm: it stores virtual keys and budgets in postgres
FROM ghcr.io/berriai/litellm-database:v1.106.4@sha256:db36453d25e76c9eb689d7d51b8e5fa48843243d7a86ed1284cf574ce0107b3f

# the current list of models, copied in at build time on every push
COPY litellm-config.yaml /app/config.yaml

# keep the old Anthropic key during rollout and isolate moderation from inspection models
ENTRYPOINT ["/bin/sh", "-c", "export INSPECTION_ANTHROPIC_API_KEY=\"${INSPECTION_ANTHROPIC_API_KEY:-${CODE_INSPECTION_API_KEY:-}}\" MODERATION_OPENAI_API_KEY=\"${OPENAI_API_KEY:-}\" && unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY && exec docker/prod_entrypoint.sh \"$@\"", "litellm-entrypoint"]
CMD ["--config", "/app/config.yaml"]