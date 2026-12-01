# syntax=docker/dockerfile:1.7
# =============================================================================
# Image Nginx + application cabinet — build multi-étapes (contexte : racine du monorepo)
#   docker build -f apps/web/Dockerfile -t cura-web .
# Nginx sert l'application (fichiers statiques) et relaie /api et /socket.io vers l'API :
# une seule origine, donc cookies SameSite=Strict et aucune règle CORS à ouvrir.
# La configuration Nginx est montée par docker compose (nginx/).
# =============================================================================
ARG NODE_VERSION=22.12-alpine

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /repo

# --- deps : couche mise en cache tant que les manifestes ne changent pas ------
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @cura/web...

# --- build : typecheck + bundle de production ---------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @cura/web build

# --- runtime : Nginx (version épinglée, identique à la configuration testée) ----
FROM nginx:1.27.5-alpine AS runtime
RUN rm -rf /usr/share/nginx/html/*
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
