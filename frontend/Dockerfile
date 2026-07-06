# Path: frontend/Dockerfile
# Purpose: Multi-stage build — compiles the Vite/React SPA, then serves the static
# output via nginx. Used for docker-compose (local parity) and VPS-style deploys.
# Note: if deploying to Vercel/Netlify, they build directly from source and this
# Dockerfile isn't needed there — see DEPLOYMENT.md.

# ---------- Stage 1: build ----------
FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Build-time env vars (Vite inlines VITE_* vars at build time, not runtime)
ARG VITE_API_URL
ARG VITE_CLOUDINARY_CLOUD_NAME
ARG VITE_CLOUDINARY_UPLOAD_PRESET
ARG VITE_RESUME_URL
ENV VITE_API_URL=$VITE_API_URL \
    VITE_CLOUDINARY_CLOUD_NAME=$VITE_CLOUDINARY_CLOUD_NAME \
    VITE_CLOUDINARY_UPLOAD_PRESET=$VITE_CLOUDINARY_UPLOAD_PRESET \
    VITE_RESUME_URL=$VITE_RESUME_URL

RUN npm run build

# ---------- Stage 2: serve ----------
FROM nginx:1.27-alpine AS runner

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://localhost:80/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
