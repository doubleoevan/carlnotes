# use -database instead of plain litellm: it stores virtual keys and budgets in postgres
FROM ghcr.io/berriai/litellm-database:1.110.4@sha256:d8cd8c5b8bde7e3959b22f5adbd5492d5a12be143173ebb1c7a4f30d07028005

# the current list of models, copied in at build time on every push
COPY litellm-config.yaml /app/config.yaml

# keep the old Anthropic key during rollout and isolate moderation from inspection models
ENTRYPOINT ["/bin/sh", "-c", "export INSPECTION_ANTHROPIC_API_KEY=\"${INSPECTION_ANTHROPIC_API_KEY:-${CODE_INSPECTION_API_KEY:-}}\" MODERATION_OPENAI_API_KEY=\"${OPENAI_API_KEY:-}\" && unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY && exec docker/prod_entrypoint.sh \"$@\"", "litellm-entrypoint"]
CMD ["--config", "/app/config.yaml"]