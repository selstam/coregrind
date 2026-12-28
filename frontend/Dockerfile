FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY packages/trainer-core/package.json packages/trainer-core/package.json
COPY packages/workout-core/package.json packages/workout-core/package.json
RUN npm ci
COPY frontend/ frontend/
COPY packages/ packages/
COPY VERSION CHANGELOG.md ./
ARG COREGRIND_COMMIT_SHA
RUN COREGRIND_COMMIT_SHA="$COREGRIND_COMMIT_SHA" npm run build

FROM nginx:1.27-alpine AS runtime
ENV COREGRIND_TRUSTED_EDGE_PROXY=255.255.255.255
ENV NGINX_ENVSUBST_FILTER=^COREGRIND_TRUSTED_EDGE_PROXY$
COPY frontend/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY LICENSE FIT-SDK-EXCEPTION.md THIRD-PARTY-NOTICES.md /usr/share/doc/coregrind/
EXPOSE 8080
