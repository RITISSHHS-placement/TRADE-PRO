# ---- Build Stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

# ---- Nginx Stage ----
FROM nginx:alpine

# Static SPA bundle
COPY --from=build /app/dist /usr/share/nginx/html

# Envsubst-templated config — the nginx image substitutes ${BACKEND_UPSTREAM}
# at container start, so the same image works on Render (public URL) and in
# local docker-compose (service hostname).
COPY nginx/templates /etc/nginx/templates

# Default upstream: the public Render backend. docker-compose overrides this
# with http://tradepro-backend:8080 for the local stack.
ENV BACKEND_UPSTREAM=https://tradepro-backend-erfj.onrender.com

EXPOSE 80

# NOTE: no custom CMD. The nginx image's own default command runs nginx in
# the foreground correctly. A custom `CMD ["nginx", "-g", "daemon off;"]`
# gets its quoting mangled on some runtimes (Render), crashing the container
# with `nginx: invalid option: "off;'"`.
